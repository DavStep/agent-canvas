// Stopping a chat's turn and messaging a chat that may be busy, for the project orchestrator
// (project.ts: stop_chat, continue_chat `when`, cancel_queued) and the canvas agent (tools.ts:
// stop_session, send_to_session, cancel_queued). Main supplies the engine side (ChatControlDeps);
// the rules live here so both agents, and the tests, share them. See docs/links.md.
//
// - Stop is the owner's Stop button: the engine interrupts the turn it runs, which the provider
//   records as a manual stop (never "interrupted"); the session stays, resumable with its context.
//   A turn another app runs cannot be stopped from here.
// - A message to a free chat is sent now. To a busy one it is queued (the run queue, runs.json:
//   it survives a relaunch and is never sent twice) and sent as its own turn once the chat is free,
//   or, with when "now", sent into the running turn where the engine takes that (Claude's
//   streaming input, Codex's turn/steer). A chat waiting on its owner (a permission or a question)
//   is never answered for them: the message queues behind it.
import type { ChatKind } from '../../shared/chatKind.ts';
import { markBrief } from '../../shared/brief.ts';
import type { ImageRef, SessionProvider } from '../../shared/chat.ts';
import type { QueuedRun, RunBy } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import type { RunsApi } from '../runs/api.ts';
import { RunError } from '../runs/store.ts';
import { workerMessage, type Attachment } from './taskAttachments.ts';
import { holdsTurn } from '../../shared/attention.ts';

export type When = 'idle' | 'now' | 'after_turn';

export interface ChatTurn {
  /** This app's own process runs the chat's current turn (so it can stop it, or steer it). */
  runsHere: boolean;
  /** Its engine takes a message into a running turn. */
  steers: boolean;
}

export interface ChatControlDeps {
  session(id: string): SessionView | undefined;
  turn(id: string): Promise<ChatTurn>;
  /** The Stop button: interrupts the turn this app runs. */
  interrupt(id: string): Promise<void>;
  /** Sends now, as the composer does: to a free chat, or into its running turn. The chat keeps
      its own model and permission mode. */
  send(id: string, text: string, images: ImageRef[], chatKind?: ChatKind): Promise<void>;
  /** Records a small system note in the chat, for the owner. */
  note(id: string, text: string): void;
  /** Checks attachment paths and keeps copies (taskAttachments.ts). */
  attachments(paths: string[]): Promise<Attachment[]>;
  runs?: RunsApi;
  /** The card once its turn has ended, or as it is after `ms`. */
  settled(id: string, ms: number): Promise<SessionView | undefined>;
}

const WHO: Record<RunBy, string> = { orchestrator: 'the project orchestrator', agent: 'the canvas agent', owner: 'you' };
const STOP_WAIT_MS = 8000;

const firstLine = (text: string | null | undefined, max = 160): string | null => {
  const line = text?.split('\n').map((l) => l.trim()).find((l) => l !== '');
  if (!line) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const nameOf = (s: SessionView): string => (s.name.trim() ? `"${s.name.trim()}"` : s.id);

/** Waiting on the owner: a permission, a question or a terminal prompt held open mid-turn. Not
    busy, and not ours to answer. A question a finished answer asks is not one: the chat is idle and
    takes the message (shared/attention.ts holdsTurn). */
export const waitsOnOwner = (s: SessionView): boolean => holdsTurn(s);

const ownerWait = (s: SessionView): string =>
  s.need === 'permission' ? 'a permission request' : s.need === 'question' ? 'a question' : 'a terminal prompt';

/** What a card says of its state, for a result. */
export function stateLine(s: SessionView): string {
  if (s.state === 'working') return 'working';
  if (s.state === 'idle') return 'idle';
  if (s.state === 'needs_you') return s.need === 'reply' ? 'idle (its answer not read yet)' : s.need === 'interrupted' ? 'interrupted' : `waiting for its owner (${ownerWait(s)})`;
  return s.state;
}

export interface StopResult { stopped: boolean; state: string; inFlight: { activity: string | null; lastAnswer: string | null } }

export interface MessageArgs { chatKind?: ChatKind; prompt: string; attachments?: string[]; when?: When }

export type MessageReceipt =
  | { text: string; state: 'sent' | 'steered' }
  | { text: string; state: 'queued'; run: string; reason: string };

export class ChatControl {
  constructor(private readonly deps: ChatControlDeps, private readonly by: RunBy, private readonly result?: { key?: string; operation?: QueuedRun['operation']; origin: string; deliver: import('./workerResults.ts').Deliver }) {}

  private card(id: string): SessionView {
    const s = this.deps.session(id);
    if (!s) throw new Error(`No chat has the id ${id}.`);
    return s;
  }

  /** Stops the chat's current turn as the Stop button would. A chat with no turn running is left as it is. */
  async stop(id: string, reason?: string): Promise<{ text: string; result: StopResult }> {
    const s = this.card(id);
    const inFlight = { activity: s.activity ?? null, lastAnswer: firstLine(s.lastAnswer) };
    const running = s.state === 'working' || waitsOnOwner(s);
    if (!running) {
      const result = { stopped: false, state: stateLine(s), inFlight };
      return { result, text: `${nameOf(s)} has no turn running (${result.state}); nothing was stopped.` };
    }
    const turn = await this.deps.turn(id);
    if (!turn.runsHere) {
      throw new Error(s.owner === 'elsewhere'
        ? `${nameOf(s)} is running in another app (the provider's own app or a terminal). Agent canvas can stop only turns it runs itself: ask the owner to stop it there.`
        : `${nameOf(s)}'s turn is not run by Agent canvas (it was started outside it), so it cannot be stopped from here: ask the owner to stop it where it runs.`);
    }
    const dropped = waitsOnOwner(s) ? ` Its pending ${ownerWait(s)} was withdrawn with it.` : '';
    await this.deps.interrupt(id);
    const why = reason?.trim();
    this.deps.note(id, `Stopped by ${WHO[this.by]}${why ? `: ${why}` : '.'}`);
    const after = (await this.deps.settled(id, STOP_WAIT_MS)) ?? s;
    const state = after.state === 'working' ? 'stopping (the turn is still winding down)' : stateLine(after);
    const result = { stopped: true, state, inFlight };
    const was = [inFlight.activity && `it was ${inFlight.activity.replace(/^./, (c) => c.toLowerCase())}`, inFlight.lastAnswer && `its last words: "${inFlight.lastAnswer}"`]
      .filter(Boolean).join('; ');
    return {
      result,
      text: `Stopped ${nameOf(s)}'s turn; it is now ${state}.${was ? ` In flight: ${was}.` : ''}${dropped} Its session and context are kept and it can be continued; work it had done stays on disk, uncommitted.`,
    };
  }

  /** Sends a message now, into the running turn, or queued for after it (MessageArgs.when). */
  async message(id: string, args: MessageArgs): Promise<string> {
    return (await this.deliverMessage(id, args)).text;
  }

  async deliverMessage(id: string, args: MessageArgs): Promise<MessageReceipt> {
    const s = this.card(id);
    const queued = this.deps.runs?.messages(id) ?? [];
    const free = s.owner !== 'elsewhere' && s.state !== 'working' && !waitsOnOwner(s) && queued.length === 0;
    const files = await this.deps.attachments(args.attachments ?? []);
    const when = args.when ?? (free ? 'idle' : 'after_turn');

    if (free) {
      await this.sendNow(s, args.prompt, files, args.chatKind);
      return { state: 'sent', text: `Sent to ${nameOf(s)} (${id}).` };
    }
    const busyWhy = s.owner === 'elsewhere' ? 'it is open in another app' : waitsOnOwner(s) ? `it is waiting for its owner (${ownerWait(s)})` : s.state === 'working' ? 'it is working' : 'messages are queued ahead of this one';
    if (when === 'idle') {
      throw new Error(`${nameOf(s)} is not free: ${busyWhy}. Use when "after_turn" to queue the message for after its turn, or "now" to send it into the running turn.`);
    }
    if (when === 'now') {
      let fallback: string;
      if (waitsOnOwner(s)) fallback = `it is waiting for its owner (${ownerWait(s)}), which is theirs to answer`;
      else if (queued.length > 0) fallback = 'messages are queued ahead of this one';
      else if (s.state !== 'working') fallback = busyWhy;
      else {
        const turn = await this.deps.turn(id);
        if (!turn.runsHere) fallback = s.owner === 'elsewhere' ? 'its turn runs in another app' : 'its turn is not run by Agent canvas';
        else if (!turn.steers) fallback = `${providerName(s.provider)} cannot take a message into a running turn`;
        else {
          await this.sendNow(s, args.prompt, files, args.chatKind);
          return { state: 'steered', text: `Sent into ${nameOf(s)}'s running turn (${id}): it reads it as it goes.` };
        }
      }
      const run = this.queue(s, args.prompt, files, args.chatKind);
      return { state: 'queued', run: run.id, reason: fallback, text: `Not sent now: ${fallback}. ${this.queuedLine(s, run)}` };
    }
    const run = this.queue(s, args.prompt, files, args.chatKind);
    const text = waitsOnOwner(s)
      ? `${nameOf(s)} is waiting for its owner (${ownerWait(s)}); that is left for them to answer. ${this.queuedLine(s, run)}`
      : this.queuedLine(s, run);
    return { state: 'queued', run: run.id, reason: busyWhy, text };
  }

  /** Takes a queued message away, by its run id, or every message queued for a chat. */
  cancel(args: { run?: string; id?: string }): string {
    const runs = this.runsApi();
    if ((args.run === undefined) === (args.id === undefined)) throw new Error('Give either run (a queued message) or id (a chat, to cancel all its queued messages).');
    const list = args.run !== undefined
      ? runs.views().filter((r) => r.id === args.run).map((r) => ({ id: r.id, message: r.message, status: r.status }))
      : (runs.messages(args.id!)).map((r) => ({ id: r.id, message: r.message, status: 'queued' as const }));
    if (list.length === 0) throw new Error(args.run !== undefined ? `No queued message is ${args.run}.` : `Nothing is queued for ${args.id}.`);
    for (const r of list) {
      if (!r.message) throw new Error(`${r.id} is not a queued message (it waits on other chats): use unlink_sessions or the card's menu.`);
      if (r.status === 'started') throw new Error(`${r.id} was already delivered.`);
      try { runs.apply({ type: 'cancelRun', id: r.id }, this.by); } catch (err) {
        throw err instanceof RunError ? new Error(err.message) : err;
      }
    }
    return list.length === 1 ? `Cancelled the queued message ${list[0]!.id}.` : `Cancelled ${list.length} queued messages.`;
  }

  private async sendNow(s: SessionView, prompt: string, files: Attachment[], chatKind?: ChatKind): Promise<void> {
    // An agent's message shows in the chat as a delegated brief (shared/brief.ts); the owner's as theirs.
    const m = await workerMessage(s.provider, this.by === 'owner' ? prompt : markBrief(prompt, { from: this.by }), files);
    const send = async (text: string) => { await this.deps.send(s.id, text, m.images, ...(chatKind ? [chatKind] as const : [])); return s.id; };
    if (this.result) await this.result.deliver(this.result.origin, s.id, m.text, send, this.result.key, undefined, undefined, this.result.operation);
    else await send(m.text);
  }

  private runsApi(): RunsApi {
    if (!this.deps.runs) throw new Error('Queued messages are not available here.');
    return this.deps.runs;
  }

  private queue(s: SessionView, prompt: string, files: Attachment[], chatKind?: ChatKind): QueuedRun {
    try {
      return this.runsApi().queue({ target: { kind: 'session', id: s.id, ...(chatKind && { chatKind }) }, after: [], prompt, ...(this.result && { returnTo: this.result.origin, operation: this.result.operation }), attachments: files, by: this.by, message: true });
    } catch (err) {
      throw err instanceof RunError ? new Error(err.message) : err;
    }
  }

  private queuedLine(s: SessionView, run: QueuedRun): string {
    const n = this.runsApi().messages(s.id).findIndex((r) => r.id === run.id) + 1;
    const until = s.owner === 'elsewhere' ? 'once the other app lets go of it and it is free' : 'as soon as its current turn ends';
    return `Queued for ${nameOf(s)} (position ${n || 1}, run ${run.id}): it is sent by itself ${until}, also after an app relaunch. cancel_queued takes it back.`;
  }
}

const providerName = (p: SessionProvider): string => (p === 'claude' ? 'Claude' : p === 'codex' ? 'Codex' : 'This agent');

/** A chat's queued messages, for project_chats and read_session. */
export function queuedSummary(runs: RunsApi | undefined, id: string): { queued?: { count: number; next: string; runs: string[] } } {
  const list = runs?.messages(id) ?? [];
  if (list.length === 0) return {};
  return { queued: { count: list.length, next: firstLine(list[0]!.prompt, 120) ?? '', runs: list.map((r) => r.id) } };
}
