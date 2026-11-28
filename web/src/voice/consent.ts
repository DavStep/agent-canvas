// The write gate: on a call, nothing that changes things (starting a task, deleting a zone or a
// note, removing an image, pushing, installing) happens on the voice's word alone. A prompt is
// not a lock, so code checks the owner's own words since the question was asked: a clear yes,
// and no hesitation in the same breath ("okay, but which one?" is a no). A click on Confirm in
// the call layer counts as a yes too.
//
// Two ways in, one rule:
// - The realtime voice calls the tool itself (`twoStepGate`): its first call is held and told to
//   ask; its second, with confirmed true, goes through only if the owner said yes since.
// - The canvas agent's own tools, in speech mode, wait in the main process (`pendingGate`): the
//   app asks out loud itself, and the owner's next words (or a click) settle it.
//
// Adapted from voicestage by snek-git, used with permission (web/js/call.js, its YES and NO
// patterns and the confirmed click). See NOTICE.

const YES = /\b(yes|yeah|yep|yup|sure|do it|go ahead|go for it|confirm(ed)?|ok(ay)?|please do|correct|affirmative|absolutely|right)\b/i;
// Hesitation counts as no, even with a yes in the same sentence.
const NO = /\b(no|nope|nah|don'?t|do not|stop|wait|cancel( that)?|hold on|hang on|not sure|unsure|maybe|actually|but|hmm+|not yet|later|never ?mind|rather not|i don'?t know|let me|which|what|why|how)\b/i;

export type Consent = 'yes' | 'no' | 'unclear';

/** What the owner's words say to "shall I?". A question back is not a yes. */
export function consentOf(text: string): Consent {
  const t = text.trim();
  if (t === '') return 'unclear';
  if (NO.test(t) || /\?\s*$/.test(t)) return 'no';
  if (YES.test(t)) return 'yes';
  return 'unclear';
}

/** A tool's call as a sentence the app can say before it asks. */
export function describeWrite(tool: string, args: Record<string, unknown>): string {
  const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
  const brief = (text: string, n = 90) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
  switch (tool) {
    case 'start_task': {
      const where = s('folder') ? s('folder').split('/').filter(Boolean).at(-1) : s('zoneId').replace(/^folder:/, '');
      return `Start a task${where ? ` in ${where}` : ''}: “${brief(s('prompt'))}”`;
    }
    case 'delete_zone': return `Delete the zone ${s('id').replace(/^custom:/, '')}`;
    case 'remove_image': return 'Take an image off the canvas';
    case 'delete_note': return 'Delete a note';
    case 'link_sessions': return 'Link sessions so one waits for another';
    case 'unlink_sessions': return 'Remove a link between sessions';
    case 'set_max_running': return 'Change how many sessions may run at once';
    case 'dismiss_open_thread': return 'Close an open thread';
    default: return `Run ${tool.replace(/_/g, ' ')}`;
  }
}

export interface HeldWrite { tool: string; key: string; heardAt: number; clicked: boolean }

/**
 * The realtime voice's gate. `check` is called for each call of a tool that changes things,
 * with what the owner has said since the call began (`heard`, one entry per utterance, newest
 * last). The first call of a tool is held; a second one with `confirmed` passes only if an
 * utterance after the hold says yes (or Confirm was clicked).
 */
export function twoStepGate() {
  let held: HeldWrite | null = null;
  const keyOf = (tool: string, args: Record<string, unknown>) => {
    const { confirmed: _c, ...rest } = args;
    return `${tool}:${JSON.stringify(rest)}`;
  };
  return {
    get held(): HeldWrite | null { return held; },
    check(tool: string, args: Record<string, unknown>, confirmed: boolean, heard: readonly string[]): 'run' | 'ask' {
      const key = keyOf(tool, args);
      if (confirmed && held && held.key === key) {
        const since = heard.slice(held.heardAt);
        // The last thing said decides: "no… actually yes" is a yes, "yes… wait" is not.
        const last = since.map(consentOf).filter((c) => c !== 'unclear').at(-1);
        if (held.clicked || last === 'yes') {
          held = null;
          return 'run';
        }
      }
      held = { tool, key, heardAt: heard.length, clicked: false };
      return 'ask';
    },
    /** Confirm pressed in the call layer, for the write that is held. */
    click(): boolean {
      if (!held) return false;
      held = { ...held, clicked: true };
      return true;
    },
    clear(): void { held = null; },
  };
}

/** The speech-mode gate: one question at a time, settled by the next clear answer or a click. */
export interface PendingWrite { id: string; tool: string; args: Record<string, unknown>; label: string }

export function pendingGate(onSettle: (id: string, ok: boolean, reason: string) => void) {
  let pending: PendingWrite | null = null;
  return {
    get pending(): PendingWrite | null { return pending; },
    open(w: PendingWrite): void {
      if (pending) onSettle(pending.id, false, 'Another change was asked for first, so nothing was done.');
      pending = w;
    },
    /** The owner said something: answers whether it settled the question (so it is not also
        sent to the agent as a new turn). An unclear answer leaves it waiting. */
    heard(text: string): boolean {
      if (!pending) return false;
      const c = consentOf(text);
      if (c === 'unclear') return false;
      const p = pending;
      pending = null;
      onSettle(p.id, c === 'yes', c === 'yes' ? '' : `The owner said “${text.trim()}”, so ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)} was not done. Ask what they want instead.`);
      return true;
    },
    click(ok: boolean): void {
      if (!pending) return;
      const p = pending;
      pending = null;
      onSettle(p.id, ok, ok ? '' : `The owner pressed Cancel, so ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)} was not done.`);
    },
    cancelAll(reason: string): void {
      if (!pending) return;
      const p = pending;
      pending = null;
      onSettle(p.id, false, reason);
    },
  };
}
