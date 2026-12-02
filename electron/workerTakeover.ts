import { createHash } from 'node:crypto';
import type { NewSessionRequest } from '../shared/bridge.ts';
import type { StartOptions } from '../server/engines/engine.ts';
import type { ChatKind } from '../shared/chatKind.ts';
import { validate } from './ipc.ts';
import { splitFiles } from '../shared/attachments.ts';
import { stripBrief } from '../shared/brief.ts';
import type { ChatState } from '../shared/chat.ts';
import { continuePrompt, isInterrupted } from '../shared/interruption.ts';
import type { RunTarget, QueuedRun } from '../shared/runs.ts';
import type { TakeoverPreview, WorkerTakeover } from '../shared/takeover.ts';
import type { SessionView } from '../shared/types.ts';
import type { RunStore } from '../server/runs/store.ts';

type NewTarget = Extract<RunTarget, {kind: 'new'}>;
interface Dependencies {
  store: RunStore;
  card(id: string): SessionView | undefined;
  locallyControlled(id: string): boolean;
  busy(id: string): boolean;
  read(id: string): Promise<ChatState>;
  original(id: string): Promise<string | null>;
  available(cwd: string): Promise<void>;
  persistSettings(id: string, target: NewTarget): Promise<void>;
  accepted(thread: string, submission: string): Promise<boolean>;
}

function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return text.slice(0, half) + '\n[… excerpt omitted …]\n' + text.slice(-half);
}

export function continuationBrief(card: SessionView, state: ChatState, original: string | null): string {
  const requests = state.items.flatMap(i => i.kind === 'user' && !i.queued && !i.questionAnswers
    ? [stripBrief(splitFiles(i.text).text).trim()] : []).filter(Boolean);
  const first = original ? stripBrief(splitFiles(original).text).trim() : state.hasOlder ? null : requests[0];
  const recent = [...new Set(requests.filter(r => r !== first))].slice(-3);
  const notes = state.items.flatMap(i => i.kind === 'assistant' && i.text.trim() && !/^(?:API Error:|You've hit your .*limit|Claude AI usage limit reached)/i.test(i.text.trim())
    ? [i.text.trim()] : []).slice(-3);
  const steps = state.items.flatMap(i => {
    if (i.kind !== 'tool') return [];
    if (i.tool === 'edit') return [`Edit (${i.status}) · ${i.diffs.slice(-5).map(d => d.path).join(', ') || i.target}`];
    if (i.tool === 'command') {
      // Arguments, environment assignments and raw output can contain credentials.
      const executable = /^\s*([\w./-]+)(?:\s|$)/.exec(i.target)?.[1] ?? 'shell';
      return [`${executable} (${i.status}${i.exitCode == null ? '' : ', exit ' + i.exitCode})`];
    }
    return [];
  }).slice(-6);
  const plan = state.plan?.filter(p => p.status !== 'completed').slice(0, 8).map(p => p.step) ?? [];
  if (!first && !recent.length) throw new Error('No task text is available for this handoff.');
  return [
    `Continue the interrupted task in ${state.cwd}. Source Claude chat: ${card.id}. Check existing changes before resuming.`,
    card.branch && 'Recorded branch · ' + excerpt(card.branch, 200),
    first && 'Original request and constraints\n' + excerpt(first, 5500),
    recent.length && 'Recent owner instructions\n' + recent.map(s => excerpt(s, 1400)).join('\n\n'),
    notes.length && 'Claude’s partial work and next steps\n' + notes.map(s => excerpt(s, 1300)).join('\n\n'),
    steps.length && 'Recorded edits and command outcomes\n' + steps.map(s => excerpt(s, 360)).join('\n'),
    plan.length && 'Remaining plan\n' + plan.map(s => excerpt(s, 220)).join('\n'),
    card.look?.length && 'Evidence in the source chat\n' + card.look.slice(0, 5).map(l => l.kind + (l.path ? ' · ' + excerpt(l.path.split('/').pop()!, 160) : '')).join('\n'),
    'Continue from the first unfinished step. Prior tool actions are historical. Ask the owner for any required permission.',
    'Omitted: attachments, reasoning, approvals, question answers, command arguments, tool output and other conversation history.' +
      (!first ? ' The original request was outside the available history.' : ''),
  ].filter(Boolean).join('\n\n');
}

export class WorkerTakeovers {
  private readonly recoveryChecks = new Map<string, string>();
  constructor(private readonly deps: Dependencies) {}

  /** Recovery can run before provider discovery. Check again when this particular candidate
      appears or advances. Unchanged boards never open provider history on a timer. */
  recover() {
    for (const t of this.deps.store.takeovers()) {
      if (t.dispatchAt === undefined || !t.candidate || t.target || this.deps.store.run(t.run)?.state !== 'failed') {
        this.recoveryChecks.delete(t.run);
        continue;
      }
      const card = this.deps.card(t.candidate);
      const revision = JSON.stringify([card?.rawStatus, card?.lastPromptAt, card?.stateSince]);
      if (this.recoveryChecks.get(t.run) === revision) continue;
      this.recoveryChecks.set(t.run, revision);
      void this.reconcile(t).catch(() => { /* Check launch in the source chat can retry an unavailable provider. */ });
    }
  }

  /** Snapshot decoration for the two chat footers. Keep the source transcript available even
      after its interruption clears or the scheduler retires the started run. */
  decorate(card: SessionView): SessionView {
    const t = this.deps.store.takeovers().findLast(op => op.target === card.id || op.source === card.id &&
      (!card.interruption || card.interruption.at === op.at || !op.target));
    if (t) {
      const run = this.deps.store.run(t.run);
      return { ...card, takeover: { run: t.run, source: t.source, at: t.at, target: t.target,
        candidate: t.candidate, allocating: t.allocating, sent: t.dispatchAt !== undefined, status: t.target ? 'started' : run?.state ?? 'failed', error: run?.error } };
    }
    if (card.provider === 'claude' && card.interruption?.kind === 'limit' && card.owner !== 'elsewhere' &&
        this.deps.locallyControlled(card.id) && !this.deps.busy(card.id)) return { ...card, canTakeover: true };
    return card;
  }

  private source(id: string, at: number) {
    const card = this.deps.card(id);
    if (!card || card.provider !== 'claude' || !isInterrupted(card) || card.interruption?.kind !== 'limit' || card.interruption.at !== at)
      throw new Error('This Claude limit interruption has changed.');
    if (!this.deps.locallyControlled(id) || card.owner === 'elsewhere') throw new Error('Choose a locally controlled Claude worker.');
    // Older versions queued automatic resets without a marker. An identical owner-addressed
    // continuation cannot safely be discarded or moved. Let the owner settle it in the queue.
    if (this.deps.store.runs().some(r => r.target.kind === 'session' && r.target.id === id &&
        (r.state === 'starting' || (!r.requestKey && r.state === 'waiting' && r.prompt === continuePrompt(card.interruption!))))) {
      throw new Error('Claude already has a continuation queued or starting. Resolve it before handing off.');
    }
    if (this.deps.busy(id)) throw new Error('This worker has a live turn or an owner decision.');
    return card;
  }

  private async context(id: string, at: number) {
    this.source(id, at);
    const state = await this.deps.read(id);
    if (state.provider !== 'claude' || !state.cwd || state.owner === 'elsewhere' || state.turn === 'running' ||
        state.items.some(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending'))
      throw new Error('This worker must finish its live turn or owner decision first.');
    const card = this.source(id, at);
    // Claude Plan remains read-only. Ask maps to Strict so moving providers cannot remove review.
    const safety = state.mode === 'default' ? 'strict' : state.safety ?? 'auto';
    const mode = state.mode === 'plan' ? 'read-only' : safety === 'turbo' ? 'full-access' : 'auto';
    return { state, card, safety, mode };
  }

  async preview(id: string, at: number): Promise<TakeoverPreview> {
    const { state, card, safety, mode } = await this.context(id, at);
    await this.deps.available(state.cwd);
    const original = state.hasOlder ? await this.deps.original(id) ??
      this.deps.store.runs().find(r => r.startedId === id && r.target.kind === 'new')?.prompt ?? null : null;
    this.source(id, at);
    const waits = this.deps.store.waitingOn(id).map(r => ({ id: r.id, title: r.target.kind === 'session'
      ? this.deps.card(r.target.id)?.name || r.target.id : r.target.kind === 'new' && r.target.title || excerpt(r.prompt, 80) }));
    const fields = { cwd: state.cwd, safety, mode, prompt: continuationBrief(card, state, original), waits };
    return { ...fields, digest: createHash('sha256').update(JSON.stringify([id, at, fields])).digest('hex') };
  }

  async confirm(id: string, at: number, digest: string): Promise<void> {
    const store = this.deps.store;
    if (store.takeoverFor(id, at)) return store.flush();
    const p = await this.preview(id, at);
    if (store.takeoverFor(id, at)) return store.flush();
    if (p.digest !== digest) throw new Error('The brief or waiting work changed. Review the updated handoff.');
    const card = this.source(id, at);
    const target: NewTarget = { kind: 'new', provider: 'codex', cwd: p.cwd, safety: p.safety, mode: p.mode,
      title: card.name || 'Continue Claude task', chatKind: card.chatKind, model: null, effort: null };
    store.queue({ target, prompt: p.prompt, after: [], by: 'owner' }, { source: id, at, folder: card.folder, waits: p.waits.map(w => w.id) });
    await store.flush();
  }

  /** Called immediately before the first submission, including when capacity delayed the start. */
  async checkDispatch(t: WorkerTakeover, run: QueuedRun) {
    const { state, safety, mode } = await this.context(t.source, t.at);
    if (run.target.kind !== 'new' || state.cwd !== run.target.cwd || safety !== run.target.safety || mode !== run.target.mode)
      throw new Error('The checkout or permissions changed. Cancel this queued replacement and review again.');
  }

  async launch(t: WorkerTakeover, run: QueuedRun, text: string, start: (
    req: NewSessionRequest, options: StartOptions & { by: 'owner'; chatKind?: ChatKind },
  ) => Promise<string>) {
    const target = run.target;
    if (target.kind !== 'new' || target.provider !== 'codex' || run.by !== 'owner') throw new Error('Invalid replacement assignment.');
    await this.checkDispatch(t, run);
    return start(validate.newSession({ ...target, text, images: [] }), {
      by: 'owner', title: target.title ?? undefined, chatKind: target.chatKind,
      takeover: {
        submission: run.id,
        allocating: active => this.deps.store.allocating(run.id, active),
        allocated: thread => this.deps.store.bindCandidate(run.id, 'codex:' + thread),
        rejected: () => this.deps.store.rejectedSubmission(run.id),
        beforeSend: async thread => {
          const id = 'codex:' + thread;
          await this.deps.persistSettings(id, target);
          await this.checkDispatch(t, run);
          await this.deps.store.submitting(run.id, id);
        },
      },
    });
  }

  async reconcile(t: WorkerTakeover) {
    const { store } = this.deps;
    if (t.target || !t.candidate || t.dispatchAt === undefined || store.run(t.run)?.state !== 'failed') return;
    if (!await this.deps.accepted(t.candidate, t.run))
      throw new Error('Codex has not confirmed this submission. Check again after its history updates.');
    await store.markStarted(t.run, t.candidate);
  }

  /** Only the trusted renderer IPC exposes confirmation. Agents can inspect ordinary queue rows. */
  handlers() {
    const timestamp = (value: unknown) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('Invalid interruption time.');
      return value;
    };
    return {
      previewTakeover: (id: unknown, at: unknown) => this.preview(validate.sessionId(id), timestamp(at)),
      confirmTakeover: (id: unknown, at: unknown, digest: unknown) => this.confirm(validate.sessionId(id), timestamp(at), validate.choice(digest)),
      retryTakeover: (id: unknown, at: unknown) => this.retry(validate.sessionId(id), timestamp(at)),
    };
  }

  async retry(id: string, at: number) {
    const t = this.deps.store.takeoverFor(id, at);
    if (!t || t.target || this.deps.store.run(t.run)?.state !== 'failed') return;
    if (t.dispatchAt !== undefined) return this.reconcile(t);
    if (t.allocating || t.candidate) throw new Error('The launch stopped before submission. Keep Claude to cancel this handoff.');
    const run = this.deps.store.run(t.run)!;
    await this.checkDispatch(t, run);
    if (run.target.kind !== 'new') throw new Error('Invalid replacement assignment.');
    await this.deps.available(run.target.cwd);
    await this.deps.store.retryTakeover(t);
  }
}
