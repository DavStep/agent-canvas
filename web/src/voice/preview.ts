// A call with no line, for looking at the call view without a key or a microphone: open the app
// with ?preview=layer (or AGENT_CANVAS_VOICE_PREVIEW=layer), or run agentCanvasVoice.preview()
// in the console. The script talks about what is really on the canvas, so the director, the
// stage and the canvas's glide all run as on a real call; hang up, mute and Esc work too.
//
// Adapted from voicestage by snek-git, used with permission (web/js/call.js preview). See NOTICE.
import { setMicLevel } from './micLevel.ts';
import type { Snapshot } from '../../../shared/types.ts';
import type { CallHost, PreviewScript } from './call.ts';
import type { VoiceLine } from './line.ts';
import { stateWords } from './stageFacts.ts';

export interface PreviewOptions {
  /** Shorter pauses (the e2e run). */
  fast?: boolean;
  snapshot(): Snapshot | null;
  /** Called when the script has run to its end. */
  onDone?: () => void;
  /** arrange: the agent opens and arranges panels as it talks (docs/agui.md), through the same
      UI tools a live call uses. */
  script?: 'tour' | 'arrange';
  /** How long the script rests at its end (the arrange scene stays for a screenshot). */
  hold?: number;
}

export function scriptedCall(opts: PreviewOptions): PreviewScript {
  return (h, call: CallHost): VoiceLine => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const k = opts.fast ? 0.25 : 1;
    const wait = (ms: number) => new Promise<void>((r) => { timer = setTimeout(r, ms * k); });
    const say = async (text: string, after = 600) => {
      if (stopped) return;
      h.onSaid('');
      h.onScript?.(text, true);
      h.onPhase('speaking');
      for (let i = 3; i < text.length + 3 && !stopped; i += 3) {
        h.onSaid(text.slice(0, Math.min(i, text.length)));
        await wait(55);
      }
      await wait(after);
    };
    const hear = async (text: string) => {
      if (stopped) return;
      h.onPhase('listening');
      h.onHeard('', false);
      // The microphone's level rises and falls as if someone were talking (the composer's glow).
      for (let i = 2; i < text.length && !stopped; i += 2) {
        h.onHeard(text.slice(0, i), false);
        setMicLevel(0.55 + 0.3 * Math.sin(i * 0.9) + 0.15 * Math.sin(i * 2.3));
        await wait(45);
      }
      setMicLevel(0);
      h.onHeard(text, true);
      await wait(350);
    };
    const think = async (ms: number) => { if (!stopped) { h.onPhase('thinking'); await wait(ms); } };
    const tool = async (name: string, args: Record<string, unknown>) => {
      if (stopped) return '';
      h.onPhase('acting');
      return call.runTool(name, args);
    };

    /** The screen arranged while talking: panels opened and sized, the board glided and filtered,
        a widget put on the stage, all through the canvas agent's UI tools. */
    const arrange = async () => {
      h.onConnected?.(0);
      h.onPhase('listening');
      await say('Hi, what can I do?', 400);
      await hear('Lay out what needs me, and open the log.');
      await think(500);
      await tool('open_panel', { panel: 'agent', size: 'narrow' });
      await tool('render_widget', { title: 'Needs you', place: 'stage', blocks: [{ type: 'status', sessions: { state: 'needs_you' } }] });
      await say('What needs you is on the stage.', 400);
      await tool('filter_board', { state: 'needs_you' });
      await tool('navigate_board', { fit: true });
      await say('The rest of the board is dimmed.', 400);
      await tool('open_panel', { panel: 'activity' });
      await say('And the activity log is open.', 400);
      await hear('Make this panel wider.');
      await tool('open_panel', { panel: 'agent', size: 'wide' });
      await say('Wider.', opts.hold ?? 400);
      if (!stopped) h.onPhase('listening');
      opts.onDone?.();
    };

    const run = async () => {
      const sessions = opts.snapshot()?.sessions ?? [];
      const needs = sessions.find((s) => s.state === 'needs_you' && s.need !== 'reply') ?? sessions[0];
      const working = sessions.find((s) => s.state === 'working' && s !== needs) ?? sessions.find((s) => s !== needs);
      h.onConnected?.(0);
      h.onPhase('listening');
      await say('Hi, what can I do?', 500);
      await hear('What needs me right now?');
      await think(900);
      if (!needs) {
        await say('Nothing is on the canvas yet.');
        return;
      }
      await tool('point_at', { kind: 'session', id: needs.id });
      await say(`${needs.name} ${stateWords(needs).word.toLowerCase()}.${working ? ` ${working.name} is still going.` : ''}`, 500);
      await tool('point_at', { kind: 'session', id: needs.id });
      await tool('show_card', { kind: 'session', id: needs.id });
      await say('Here it is in brief.', 500);
      await hear('Pin that.');
      await tool('pin_card', {});
      await say('Pinned.', 400);
      await hear('And what did this week cost?');
      await think(600);
      await tool('show_card', { kind: 'usage', period: '7d' });
      await say('The usage card has it, split between this app’s own agents and the work.', 500);
      await hear('Clear the stage.');
      await tool('clear_stage', {});
      await say('Cleared. The pinned card stays.', 400);
      await hear('Clear everything.');
      await tool('clear_stage', { all: true });
      await say('All clear. Anything else?', 300);
      if (!stopped) h.onPhase('listening');
      opts.onDone?.();
    };
    void (opts.script === 'arrange' ? arrange() : run());

    return {
      kind: 'preview',
      stop: () => { stopped = true; clearTimeout(timer); setMicLevel(0); },
      setMuted: () => {},
      ask: (text) => h.onHeard(text, true),
      notify: () => {},
      note: () => {},
      afterSpeech: (done) => done(),
      stopSpeaking: () => {},
    };
  };
}
