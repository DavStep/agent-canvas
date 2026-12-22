import { isOperation } from '../../shared/operations.ts';
// The queue of runs (shared/runs.ts) and each project's max running, kept in runs.json in the
// app's data folder so a relaunch picks them up again. Changes from the owner and the agents come
// as RunOps; the scheduler moves a run through starting and started, and each of those is on
// disk before the run is sent, so a run is never sent twice (docs/links.md).
import { isChatKind } from '../../shared/chatKind.ts';
import { MAX_FILES } from '../../shared/attachments.ts';
import { randomUUID } from 'node:crypto';
import {
  isPlanId, MAX_AFTER, MAX_PROMPT, MAX_RUNNING_LIMIT, planId, runOfPlan, targetNode, wouldCycle,
  type MessageAction, type QueuedRun, type RunAttachment, type RunBy, type RunHold, type RunMode, type RunOp, type RunTarget,
} from '../../shared/runs.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';

import { migrateCaps } from './capacity.ts';
import { failedStart } from './failure.ts';
import { resetRunKey } from '../limitResets.ts';
import type { WorkerTakeover } from '../../shared/takeover.ts';

export const projectRequestKey = (id: string) => 'cross-project:' + id;
export const isProjectRequest = (run: QueuedRun) => !!run.requestKey?.startsWith(projectRequestKey(''));

// Compare the same bounded reason that we publish. Each change wakes the workflow runner.
const storedHold = ({ status, reason }: RunHold): RunHold => ({ status, reason: reason.slice(0, 300) });

interface PlanReceipt { run: string; session: string; at: number }

export interface RunsFile { version: 1; runs: QueuedRun[]; maxRunning: Record<string, number>; plans?: PlanReceipt[]; dismissedFailures?: QueuedRun[]; takeovers?: WorkerTakeover[] }

/** A run the app was sending when it closed: it may or may not have arrived, so it is not sent again. */
export const CLOSED_WHILE_STARTING = 'Agent canvas closed while this was being sent. Check the session, then try again or remove it.';
/** Sent runs older than this are forgotten when the file is read. */
const KEEP_STARTED_MS = 2 * 24 * 60 * 60 * 1000;

const log = (message: string): void => { process.stderr.write(`agent-canvas: ${message}\n`); };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNullStr = (v: unknown): v is string | null => v === null || typeof v === 'string';

function isTarget(v: unknown): v is RunTarget {
  if (!isRecord(v) || (v.chatKind !== undefined && !isChatKind(v.chatKind))) return false;
  if (v.kind === 'session') return isStr(v.id) && v.id !== '';
  if (v.kind === 'new') {
    return isStr(v.cwd) && (v.provider === 'claude' || v.provider === 'codex' || v.provider === 'acp')
      && (v.loginBinding === undefined || (isStr(v.loginBinding) && /^[a-f0-9]{64}$/.test(v.loginBinding)))
      && isNullStr(v.model) && isNullStr(v.effort) && isNullStr(v.mode) && isNullStr(v.title) && (v.agent === undefined || isStr(v.agent))
      && (v.safety === undefined || v.safety === 'strict' || v.safety === 'auto' || v.safety === 'turbo');
  }
  if (v.kind === 'handoff') {
    return isStr(v.cwd) && isNullStr(v.provider) && isNullStr(v.model) && isNullStr(v.mode);
  }
  return false;
}

/** One stored run, checked field by field: a damaged one is dropped, never the whole file. */
export function isRun(v: unknown): v is QueuedRun {
  return isRecord(v) && isStr(v.id) && v.id !== '' && isTarget(v.target)
    && Array.isArray(v.after) && v.after.every((a) => isStr(a) && a !== '')
    && (v.mode === 'all' || v.mode === 'any') && isStr(v.prompt) && typeof v.handOff === 'boolean'
    && (v.board === undefined || (isRecord(v.board) && isStr(v.board.title) && isStr(v.board.zoneId)
      && (v.board.result === undefined || (isRecord(v.board.result) && typeof v.board.result.at === 'number' && isStr(v.board.result.text)))))
    && (v.attachments === undefined || (Array.isArray(v.attachments) && v.attachments.every((a) => isRecord(a) && isStr(a.path) && isStr(a.name) && isNullStr(a.mime))))
    && (v.by === 'owner' || v.by === 'agent' || v.by === 'orchestrator')
    && typeof v.createdAt === 'number' && Number.isFinite(v.createdAt)
    && (v.state === 'waiting' || v.state === 'starting' || v.state === 'started' || v.state === 'failed')
    && (v.startedAt === undefined || typeof v.startedAt === 'number') && (v.startedId === undefined || isStr(v.startedId))
    && (v.failureAttempt === undefined || (typeof v.failureAttempt === 'number' && Number.isSafeInteger(v.failureAttempt) && v.failureAttempt >= 0))
    && (v.operation === undefined || isOperation(v.operation))
    && (v.updateReview === undefined || (v.target.kind === 'new' && isRecord(v.updateReview) && isStr(v.updateReview.installed) &&
      Array.isArray(v.updateReview.files) && v.updateReview.files.length > 0 && v.updateReview.files.every(isStr)))
    && (v.requestKey === undefined || isStr(v.requestKey))
    && (v.error === undefined || isStr(v.error))
    && (v.message === undefined || (v.message === true && v.target.kind === 'session' && v.after.length === 0))
    && (v.messageVersion === undefined || (typeof v.messageVersion === 'number' && Number.isSafeInteger(v.messageVersion)))
    && (v.messageDraft === undefined || (v.message === true && isStr(v.messageDraft)))
    && (v.scheduled === undefined || v.scheduled === true)
    && (v.composer === undefined || (v.message === true && v.by === 'owner' && isRecord(v.composer)
      && (v.composer.provider === 'claude' || v.composer.provider === 'codex' || v.composer.provider === 'acp')
      && (v.composer.workerHeader === undefined || isStr(v.composer.workerHeader))
      && (v.composer.noteBody === undefined || isStr(v.composer.noteBody))
      && (v.composer.noteId === undefined || isStr(v.composer.noteId))
      && (v.composer.files === undefined || (Array.isArray(v.composer.files) && v.composer.files.every(f => isRecord(f) && isStr(f.path) && isStr(f.name))))))
    && (v.workflow === undefined || (isRecord(v.workflow) && isStr(v.workflow.run) && isStr(v.workflow.step)))
    && (v.hold === undefined || (isRecord(v.hold) && (v.hold.status === 'waiting' || v.hold.status === 'blocked') && isStr(v.hold.reason)));
}

function isRunsFile(v: unknown): v is RunsFile {
  return isRecord(v) && v.version === 1 && Array.isArray(v.runs) && isRecord(v.maxRunning);
}

/** What a run read from disk becomes: one caught mid-send fails (it is not sent again). */
export function afterRelaunch(runs: unknown[], maxRunning: Record<string, unknown>, now: number): RunsFile {
  const kept: QueuedRun[] = [];
  for (const r of runs) {
    if (!isRun(r)) { log('runs.json: dropped a damaged run'); continue; }
    if (!r.board && !r.updateReview && r.state === 'started' && now - (r.startedAt ?? r.createdAt) > KEEP_STARTED_MS) continue;
    kept.push(r.state === 'starting' ? { ...r, state: 'failed', error: CLOSED_WHILE_STARTING, failureAttempt: (r.failureAttempt ?? 0) + 1 } : r);
  }
  const limits: Record<string, number> = {};
  for (const [folder, max] of Object.entries(maxRunning)) {
    if (typeof max === 'number' && Number.isInteger(max) && max >= 1 && max <= MAX_RUNNING_LIMIT) limits[folder] = max;
  }
  return { version: 1, runs: kept, maxRunning: limits };
}

/** A new run's fields, before it has an id and a state. */
export interface RunDraft {
  operation?: QueuedRun['operation'];
  returnTo?: string;
  target: RunTarget; after: string[]; mode?: RunMode; prompt: string; handOff?: boolean; by: RunBy;
  attachments?: RunAttachment[];
  /** A message for a busy chat (QueuedRun.message): a session target, after []. */
  message?: boolean;
  composer?: QueuedRun['composer'];
  scheduled?: true;
  amend?: 'append' | 'replace';
  requestKey?: string;
  updateReview?: QueuedRun['updateReview'];
  /** A workflow step (QueuedRun.workflow), and the hold it starts with. */
  workflow?: import('../../shared/runs.ts').RunWorkflowTag;
  hold?: RunHold;
}

/** A refused change, in words for the owner or the agent. */
export class RunError extends Error {}

const newRunId = (): string => `run-${randomUUID().slice(0, 8)}`;
const pending = (r: QueuedRun): boolean => r.state !== 'started';

export class RunStore {
  private list: QueuedRun[];
  private plans: PlanReceipt[] = [];
  private dismissedFailures: QueuedRun[] = [];
  private transfers: WorkerTakeover[] = [];
  private limits: Record<string, number>;
  private readonly listeners = new Set<() => void>();
  private chain: Promise<void> = Promise.resolve();
  private readonly changingMessages = new Set<string>();
  private draftSave?: Promise<void>;

  changingMessage(id: string) { return this.changingMessages.has(id); }

  private constructor(private readonly file: string | null, data: RunsFile, private readonly now: () => number) {
    this.list = data.runs;
    this.limits = data.maxRunning;
  }

  /** The queue in `file`, or an empty one kept in memory only (file null: the demo). */
  static async load(file: string | null, now: () => number = Date.now): Promise<RunStore> {
    if (file === null) return new RunStore(null, { version: 1, runs: [], maxRunning: {} }, now);
    const raw = await loadJson<RunsFile>(file, { version: 1, runs: [], maxRunning: {} }, isRunsFile);
    const data = afterRelaunch(raw.runs, raw.maxRunning, now());
    const store = new RunStore(file, data, now);
    if (Array.isArray(raw.dismissedFailures)) store.dismissedFailures = raw.dismissedFailures.filter(isRun);
    if (raw.takeovers !== undefined) {
      if (!Array.isArray(raw.takeovers) || !raw.takeovers.every(t => t && isStr(t.source) && isStr(t.run) &&
        Number.isFinite(t.at) && isStr(t.folder) && Array.isArray(t.waits) && t.waits.every(isStr) &&
        (t.allocating === undefined || t.allocating === true) &&
        (t.candidate === undefined || (isStr(t.candidate) && t.candidate.startsWith('codex:'))) &&
        (t.dispatchAt === undefined || (t.candidate && Number.isFinite(t.dispatchAt))) &&
        (t.target === undefined || (t.candidate === t.target && Number.isFinite(t.dispatchAt))))) throw new Error('Cannot read the saved worker takeovers.');
      store.transfers = raw.takeovers;
    }
    if (Array.isArray(raw.plans)) store.plans = raw.plans.filter(p => p && typeof p.run === 'string' &&
      typeof p.session === 'string' && Number.isFinite(p.at) && now() - p.at < KEEP_STARTED_MS).slice(-1024);
    // Runs caught mid-send are failed on disk at once.
    if (data.runs.length !== raw.runs.length || data.runs.some((r, i) => r !== raw.runs[i])) await store.save();
    return store;
  }

  runs(): readonly QueuedRun[] { return this.list; }
  run(id: string): QueuedRun | undefined { return this.list.find((r) => r.id === id); }
  resolvePlan(id: string): string {
    if (!isPlanId(id)) return id;
    const run = runOfPlan(id);
    return this.run(run)?.startedId ?? this.plans.find(p => p.run === run && this.now() - p.at < KEEP_STARTED_MS)?.session ?? id;
  }

  takeovers(): readonly WorkerTakeover[] { return this.transfers; }

  takeoverFor(source: string, at?: number): WorkerTakeover | undefined {
    return this.transfers.findLast(t => t.source === source && (at === undefined || t.at === at));
  }

  waitingOn(id: string): QueuedRun[] {
    return this.list.filter(r => (r.state === 'waiting' || r.state === 'failed') && r.after.includes(id));
  }

  /** An uncertain thread/start cannot be repeated just because no id came back before a quit. */
  async allocating(run: string, active: boolean): Promise<void> {
    const transfer = this.transfers.find(t => t.run === run);
    if (!transfer || transfer.candidate || (active && transfer.allocating)) throw new RunError('A replacement launch is already in progress.');
    this.transfers = this.transfers.map(t => t === transfer ? { ...t, allocating: active ? true : undefined } : t);
    await this.save();
  }

  /** Save the native id as soon as thread/start answers, before renaming or sending anything. */
  async bindCandidate(run: string, candidate: string): Promise<void> {
    const transfer = this.transfers.find(t => t.run === run);
    if (!transfer || transfer.candidate || !candidate.startsWith('codex:')) throw new RunError('The replacement already has a thread.');
    this.transfers = this.transfers.map(t => t === transfer ? { ...t, candidate, allocating: undefined } : t);
    await this.save();
  }

  async submitting(run: string, candidate: string): Promise<void> {
    const transfer = this.transfers.find(t => t.run === run);
    if (!transfer || transfer.candidate !== candidate || transfer.dispatchAt !== undefined) throw new RunError('The replacement submission has already started.');
    this.transfers = this.transfers.map(t => t === transfer ? { ...t, dispatchAt: this.now() } : t);
    await this.save();
  }

  async rejectedSubmission(run: string): Promise<void> {
    this.transfers = this.transfers.map(t => t.run === run && !t.target ? { ...t, dispatchAt: undefined } : t);
    await this.save();
  }

  async retryTakeover(t: WorkerTakeover): Promise<void> {
    if (!this.transfers.includes(t) || t.candidate || t.allocating || this.run(t.run)?.state !== 'failed') return;
    await this.markWaiting(t.run);
  }

  maxRunning(): Readonly<Record<string, number>> { return this.limits; }

  migrateLimits(projects: ReadonlyMap<string, string>): void {
    const next = migrateCaps(this.limits, projects);
    if (JSON.stringify(next) === JSON.stringify(this.limits)) return;
    this.limits = next;
    this.changed();
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** The run not sent yet whose card is `node` (a session id or a planned card's id). */
  pendingFor(node: string): QueuedRun | undefined {
    if (isPlanId(node)) {
      const r = this.run(runOfPlan(node));
      return r && pending(r) ? r : undefined;
    }
    return this.list.find((r) => pending(r) && !r.message && r.target.kind === 'session' && r.target.id === node);
  }

  /** The messages queued for a chat and not sent yet, next first. */
  messagesFor(id: string): QueuedRun[] {
    return this.list.filter((r) => r.message && pending(r) && r.target.kind === 'session' && r.target.id === id)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Check the row the owner actually saw. Never address a chat by its current queue position. */
  message(op: MessageAction): QueuedRun {
    const r = this.run(op.id);
    if (r && isProjectRequest(r) && op.action !== 'remove')
      throw new RunError('Project requests cannot be edited or steered.');
    if (this.changingMessage(op.id) || !r?.message || r.target.kind !== 'session' || r.target.id !== op.session || r.after.length ||
        r.workflow || r.hold || r.scheduled || r.state === 'started' || r.state === 'starting' ||
        (r.messageVersion ?? 0) !== op.version) throw new RunError('This queued message changed or is already being sent.');
    return r;
  }

  /** Keep the old row claimed while its replacement is written. A disk error leaves the
      editor and its current text in place, and cannot release the previous prompt. */
  private async commitMessage(run: QueuedRun, replacement: QueuedRun | null) {
    this.changingMessages.add(run.id);
    const update = (rows: QueuedRun[]) => replacement
      ? rows.map(r => r === run ? replacement : r)
      : rows.filter(r => r !== run);
    try {
      await this.save(update);
      this.list = update(this.list);
    } finally {
      this.changingMessages.delete(run.id);
      this.publish();
    }
  }

  async changeMessage(op: MessageAction): Promise<string | void> {
    const r = this.message(op);
    const editing = r.messageDraft !== undefined;
    if (editing !== ['read', 'draft', 'save', 'cancel'].includes(op.action))
      throw new RunError('This queued message changed. Check its current text.');
    const next = { ...r, messageVersion: op.version + 1 };
    switch (op.action) {
      case 'read': return r.messageDraft;
      case 'edit': return this.commitMessage(r, { ...next, messageDraft: r.prompt });
      case 'draft':
      case 'save': {
        if (typeof op.text !== 'string' || op.text.length > MAX_PROMPT) throw new RunError('Invalid message length.');
        if (op.action === 'draft') {
          // Keep typing private to the editor. No canvas snapshot or scheduler tick per keystroke.
          this.list = this.list.map(item => item === r ? { ...r, messageDraft: op.text } : item);
          // Coalesce changes arriving while another disk write is in flight.
          return this.draftSave ??= this.save(rows => { this.draftSave = undefined; return rows; });
        }
        const prompt = op.text.trim();
        if (!prompt && !r.attachments?.length && !r.composer?.files?.length && !r.composer?.noteBody) throw new RunError('Enter a message.');
        return this.commitMessage(r, { ...next, prompt, messageDraft: undefined });
      }
      case 'cancel': return this.commitMessage(r, { ...next, messageDraft: undefined });
      case 'remove': return this.commitMessage(r, null);
      case 'retry': this.apply({ type: 'retryRun', id: r.id, attempt: r.failureAttempt }, 'owner'); break;
      default: throw new RunError('Unknown queued message action.');
    }
    await this.flush();
  }

  /** Adds a run (a planned session, a handoff, or a prompt for a session). */
  queue(draft: RunDraft, transfer?: Pick<WorkerTakeover, 'source' | 'at' | 'waits' | 'folder'>): QueuedRun {
    const prompt = draft.prompt.trim();
    if (prompt === '' && !draft.attachments?.length && !draft.composer?.files?.length && !draft.composer?.noteBody) throw new RunError('A queued run needs a prompt: what to send when it starts.');
    if (prompt.length > MAX_PROMPT) throw new RunError('That prompt is too long.');
    const after = [...new Set(draft.after.map(id => this.resolvePlan(id)))];
    if (draft.requestKey?.startsWith('limit-reset:')) {
      const seen = this.dismissedFailures.find(r => r.requestKey === draft.requestKey);
      if (seen) throw new RunError('This usage-limit continuation was already dismissed.');
    }
    if (draft.requestKey && draft.target.kind === 'new') {
      const existing = this.list.find(r => r.requestKey === draft.requestKey && r.state !== 'started');
      if (existing) return existing;
    }
    if (after.length > MAX_AFTER) throw new RunError(`A run can wait for at most ${MAX_AFTER} sessions.`);
    if (draft.message) {
      if (draft.target.kind !== 'session' || after.length > 0) throw new RunError('A queued message goes to one chat and waits for nothing but its turn.');
    } else if (draft.target.kind === 'session') {
      const existing = this.pendingFor(draft.target.id);
      if (isPlanId(draft.target.id) && (!existing || !draft.amend)) throw new RunError('This plan already started. Refresh its chat id.');
      if (existing && draft.amend) {
        if (existing.workflow) throw new RunError('This brief belongs to a workflow step.');
        let full = prompt;
        if (draft.amend === 'append') {
          const repeated = existing.prompt === prompt || existing.prompt.endsWith('\n\n' + prompt);
          full = repeated ? existing.prompt : existing.prompt + '\n\n' + prompt;
        }
        if (full.length > MAX_PROMPT) throw new RunError('The amended brief is too long.');
        const files = [...new Map([...(existing.attachments ?? []), ...(draft.attachments ?? [])].map(a => [a.path, a])).values()];
        if (files.length > MAX_FILES) throw new RunError(`An amended brief can include at most ${MAX_FILES} attachments.`);
        return this.link({ type: 'link', from: after, to: draft.target.id, prompt: full, mode: draft.mode, handOff: draft.handOff }, draft.by, files, draft.target.chatKind);
      }
      if (existing) throw new RunError('That session already has a queued run; link to it to add more to wait for.');
      if (wouldCycle(this.list, after, draft.target.id)) throw new RunError(loopText);
    }
    for (const a of after) if (isPlanId(a) && !this.run(runOfPlan(a))) throw new RunError(`No planned session is ${a}.`);
    const run: QueuedRun = {
      id: transfer ? `run-${randomUUID()}` : newRunId(), ...(draft.operation && { operation: draft.operation }), ...(draft.returnTo && { returnTo: draft.returnTo }), ...(draft.requestKey && { requestKey: draft.requestKey }), target: draft.target, after, mode: draft.mode ?? 'all', prompt, handOff: draft.handOff ?? false,
      ...(draft.attachments && draft.attachments.length > 0 ? { attachments: draft.attachments } : {}),
      by: draft.by, createdAt: this.now(), state: 'waiting', ...(draft.message ? { message: true as const } : {}),
      ...(draft.composer && { composer: draft.composer }),
      ...(draft.scheduled && { scheduled: draft.scheduled }),
      ...(draft.updateReview && { updateReview: draft.updateReview }),
      ...(draft.workflow ? { workflow: { run: draft.workflow.run, step: draft.workflow.step } } : {}),
      ...(draft.hold ? { hold: storedHold(draft.hold) } : {}),
    };
    if (transfer) {
      const previous = this.takeoverFor(transfer.source, transfer.at);
      if (previous || this.transfers.some(t => t.source === transfer.source && !t.target)) throw new RunError('This interruption already has a replacement.');
      const resetKey = resetRunKey(transfer.source, transfer.at);
      const reset = this.list.find(r => r.requestKey === resetKey);
      if (reset && (reset.state === 'starting' || reset.state === 'started')) throw new RunError('Claude is already resuming after its reset.');
      if (reset) this.list = this.list.filter(r => r !== reset);
      this.transfers = [...this.transfers, { ...transfer, run: run.id }];
    }
    this.list = [...this.list, run];
    this.changed();
    return run;
  }

  private link(op: Extract<RunOp, { type: 'link' }>, by: RunBy, attachments?: RunAttachment[], chatKind?: import('../../shared/chatKind.ts').ChatKind): QueuedRun {
    const from = [...new Set(op.from.map(id => this.resolvePlan(id)))];
    if (from.includes(op.to)) throw new RunError('A session cannot wait for itself.');
    const existing = this.pendingFor(op.to);
    if (!existing) {
      if (isPlanId(op.to)) throw new RunError(`No planned session is ${op.to}.`);
      return this.queue({ target: { kind: 'session', id: op.to }, after: from, mode: op.mode, prompt: op.prompt ?? '', handOff: op.handOff, by });
    }
    // A continuation's node is its session id. Its own plan alias is a self-link too.
    if (from.includes(planId(existing.id))) throw new RunError('A run cannot wait for itself.');
    if (isProjectRequest(existing)) throw new RunError('Project requests cannot be linked or edited.');
    if (existing.state === 'starting') throw new RunError('That run is being sent.');
    if (this.transfers.some(t => t.run === existing.id)) throw new RunError('The owner approved this replacement brief.');
    const node = targetNode(existing) ?? op.to;
    const added = from.filter((f) => !existing.after.includes(f));
    if (wouldCycle(this.list.filter((r) => r !== existing), [...existing.after, ...added], node)) throw new RunError(loopText);
    if (existing.after.length + added.length > MAX_AFTER) throw new RunError(`A run can wait for at most ${MAX_AFTER} sessions.`);
    const prompt = op.prompt?.trim();
    return this.replace(existing.id, {
      // An explicit change makes an automatic reset the owner's/agent's addressed work.
      ...(existing.requestKey?.startsWith('limit-reset:') ? { requestKey: undefined } : {}),
      ...(chatKind && existing.target.kind !== 'handoff' && { target: { ...existing.target, chatKind } }),
      after: [...existing.after, ...added],
      ...(prompt ? { prompt } : {}),
      ...(attachments?.length ? { attachments } : {}),
      ...(op.mode ? { mode: op.mode } : {}),
      ...(op.handOff !== undefined ? { handOff: op.handOff } : {}),
      // A failed run linked again waits again.
      ...(existing.state === 'failed' ? { state: 'waiting' as const, error: undefined } : {}),
    });
  }

  /** The owner's or an agent's change. Throws a RunError with a sentence when it cannot be done. */
  apply(op: RunOp, by: RunBy): QueuedRun | null {
    if ('id' in op && (this.changingMessage(op.id) || this.run(op.id)?.messageDraft !== undefined)) throw new RunError('Finish editing the queued message first.');
    if (op.type === 'editRun' || op.type === 'retryRun') {
      const run = this.run(op.id);
      if (run && isProjectRequest(run)) throw new RunError('Send a fresh project request from the originating chat.');
    }
    const transfer = 'id' in op && this.transfers.find(t => t.run === op.id);
    if (transfer && op.type !== 'groupRun' && op.type !== 'ungroupRun') {
      // An ambiguous dispatch can only be reconciled against its allocated native thread.
      if (by !== 'owner' || op.type !== 'cancelRun' || transfer.dispatchAt !== undefined || this.run(op.id)?.state === 'starting') {
        throw new RunError('Manage this replacement from the interrupted Claude chat.');
      }
      this.transfers = this.transfers.filter(t => t !== transfer);
    }
    switch (op.type) {
      case 'link': return this.link({ ...op, to: this.resolvePlan(op.to) }, by);
      case 'unlink': {
        const run = this.pendingFor(op.to) ?? this.list.find((r) => r.state === 'started' && (r.startedId === op.to || targetNode(r) === op.to) && r.after.includes(op.from));
        if (!run || !run.after.includes(op.from)) throw new RunError('There is no such link.');
        if (run.state === 'starting') throw new RunError('That run is being sent.');
        const after = run.after.filter((a) => a !== op.from);
        if (after.length === 0) { this.remove(run.id); return null; }
        return this.replace(run.id, { after });
      }
      case 'groupRun': {
        const run = this.run(op.id);
        if (!run || !run.after.length) throw new RunError('This dependency is no longer available.');
        return this.replace(op.id, { board: { ...run.board, title: op.title, zoneId: op.zoneId } });
      }
      case 'ungroupRun': {
        const run = this.run(op.id);
        if (!run?.board) return null;
        if (run.board.result) { this.remove(run.id); return null; }
        return this.replace(op.id, { board: undefined });
      }
      case 'cancelRun':
        if (!this.run(op.id)) throw new RunError(`No queued run is ${op.id}.`);
        if (this.run(op.id)?.state === 'starting') throw new RunError('That run is being sent.');
        this.remove(op.id);
        return null;
      case 'editRun': {
        const run = this.run(op.id);
        if (!run) throw new RunError(`No queued run is ${op.id}.`);
        if (!pending(run) || run.state === 'starting') throw new RunError('That run has already started.');
        const prompt = op.prompt?.trim();
        if (op.prompt !== undefined && !prompt) throw new RunError('A queued run needs a prompt.');
        return this.replace(op.id, { ...(run.requestKey?.startsWith('limit-reset:') ? { requestKey: undefined } : {}), ...(prompt ? { prompt } : {}), ...(op.mode ? { mode: op.mode } : {}), ...(op.handOff !== undefined ? { handOff: op.handOff } : {}) });
      }
      case 'dismissFailedStart': {
        const run = this.run(op.id);
        if (by !== 'owner' || run?.state !== 'failed' || (run.failureAttempt ?? 0) !== op.attempt)
          throw new RunError('This failed attempt is no longer available to dismiss.');
        if (!failedStart(run, this.list, this.transfers).canDismiss)
          throw new RunError('This run belongs to linked work. Manage it from its queue.');
        // Release the standalone wait, retaining its failed prompt, error and reset identity on disk.
        this.dismissedFailures.push(run);
        this.remove(run.id);
        return null;
      }
      case 'retryRun': {
        const run = this.run(op.id);
        if (!run) throw new RunError(`No queued run is ${op.id}.`);
        if (run.state !== 'failed') throw new RunError('Only a run that failed can be tried again.');
        if (op.attempt !== undefined && (run.failureAttempt ?? 0) !== op.attempt) throw new RunError('The failed attempt has changed.');
        if (failedStart(run, this.list, this.transfers).reset) throw new RunError('Open the chat to continue its current interruption.');
        return this.replace(op.id, { state: 'waiting', error: undefined });
      }
      case 'setMaxRunning': {
        const next = { ...this.limits };
        if (op.max === null) delete next[op.folder];
        else next[op.folder] = op.max;
        this.limits = next;
        this.changed();
        return null;
      }
    }
  }

  // ── The scheduler's moves; each resolves once it is on disk ────────────────────────────────

  /** Marked before it is sent, and on disk before that send begins. */
  markStarting(id: string): Promise<void> {
    this.replace(id, { state: 'starting' });
    return this.chain;
  }

  /** Sent: a planned session's waiters now wait for the session it became. */
  markStarted(id: string, startedId: string): Promise<void> {
    const plan = planId(id);
    const transfer = this.transfers.find(t => t.run === id);
    if (transfer) {
      if (transfer.target === startedId) return this.flush();
      if (transfer.dispatchAt === undefined || transfer.candidate !== startedId) throw new RunError('Codex did not confirm the recorded replacement.');
    }
    // An any-join may already be sending and new waits may have arrived during thread/start.
    // The confirmation covers all waits still unsent at acceptance, never a prompt addressed to A.
    const waits = transfer ? this.waitingOn(transfer.source).map(r => r.id) : [];
    const approved = new Set(waits);
    const next = this.list.map(r => {
      if (r.id === id) return { ...r, state: 'started' as const, startedAt: this.now(), startedId, error: undefined };
      const move = transfer && approved.has(r.id) && (r.state === 'waiting' || r.state === 'failed') && r.after.includes(transfer.source);
      if (!move && !r.after.includes(plan)) return r;
      return { ...r, after: [...new Set(r.after.map(a => a === plan || (move && a === transfer.source) ? startedId : a))] };
    });
    if (transfer) {
      for (const [i, r] of next.entries()) {
        const to = targetNode(r);
        if (r !== this.list[i] && r.state !== 'started' && to && wouldCycle(next, r.after, to)) throw new RunError(loopText);
      }
      this.transfers = this.transfers.map(t => t === transfer ? { ...t, target: startedId, waits } : t);
    }
    const kind = this.run(id)?.target.kind;
    if (kind === 'new' || kind === 'handoff') {
      this.plans = this.plans.filter(p => p.run !== id && this.now() - p.at < KEEP_STARTED_MS).slice(-1023);
      this.plans.push({ run: id, session: startedId, at: this.now() });
    }
    this.list = next;
    this.changed();
    return this.chain;
  }

  markFailed(id: string, error: string): Promise<void> {
    this.replace(id, { state: 'failed', error, failureAttempt: (this.run(id)?.failureAttempt ?? 0) + 1 });
    return this.chain;
  }

  /** Not sent after all (its session turned out busy): it waits again. */
  markWaiting(id: string): Promise<void> {
    this.replace(id, { state: 'waiting' });
    return this.chain;
  }

  finishBoard(id: string, at: number, answer: string | null): void {
    const board = this.run(id)?.board;
    if (board && !board.result) this.replace(id, { board: { ...board, result: { at, text: answer?.trim().slice(0, 2000) ?? '' } } });
  }

  /** Sent runs whose session has finished with them: their lines go. */
  retire(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    this.list = this.list.filter((r) => !gone.has(r.id));
    this.changed();
  }

  // ── The workflow runner's moves (server/workflows/runner.ts) ───────────────────────────────

  /** Holds a run not sent yet, or lets it go (null). A run already on its way is left alone. */
  setHold(id: string, hold: RunHold | null): void {
    const run = this.run(id);
    if (!run || run.state === 'started' || run.state === 'starting') return;
    const next = hold ? storedHold(hold) : undefined;
    if (run.hold?.status === next?.status && run.hold?.reason === next?.reason) return;
    this.replace(id, { hold: next });
  }

  /** What a run not sent yet waits for, set outright (a skipped step's downstreams); unlike
      unlink, a run left waiting for nothing stays. */
  setAfter(id: string, after: string[]): void {
    const run = this.run(id);
    if (!run || run.state === 'started' || run.state === 'starting') return;
    const next = [...new Set(after)].filter((a) => a !== targetNode(run)).slice(0, MAX_AFTER);
    if (next.length === run.after.length && next.every((a, i) => a === run.after[i])) return;
    if (wouldCycle(this.list.filter((r) => r !== run), next, targetNode(run) ?? id)) throw new RunError(loopText);
    this.replace(id, { after: next });
  }

  /** Resolves when every save asked for so far is written. */
  flush(): Promise<void> { return this.chain; }

  private replace(id: string, patch: Partial<QueuedRun>): QueuedRun {
    let found: QueuedRun | null = null;
    this.list = this.list.map((r) => {
      if (r.id !== id) return r;
      const next = { ...r, ...patch };
      if (r.message && (patch.state || patch.prompt !== undefined)) next.messageVersion = (r.messageVersion ?? 0) + 1;
      for (const k of Object.keys(next) as (keyof QueuedRun)[]) if (next[k] === undefined) delete next[k];
      found = next;
      return next;
    });
    if (found === null) throw new RunError(`No queued run is ${id}.`);
    this.changed();
    return found;
  }

  private remove(id: string): void {
    this.list = this.list.filter((r) => r.id !== id);
    this.changed();
  }

  private changed(): void {
    void this.save().catch((err: unknown) => log(`runs.json not saved: ${(err as Error).message}`));
    this.publish();
  }

  private publish() {
    for (const cb of [...this.listeners]) {
      try { cb(); } catch (err) { log(`run listener failed: ${(err as Error).message}`); }
    }
  }

  /** Writes the queue as it is when the write begins; writes never overlap. */
  private save(update?: (rows: QueuedRun[]) => QueuedRun[]): Promise<void> {
    if (this.file === null) return Promise.resolve();
    const file = this.file;
    this.chain = this.chain
      .catch(() => {}) // A later write retries the whole current queue.
      .then(() => saveJsonAtomic(file, { version: 1, runs: update ? update(this.list) : this.list, maxRunning: this.limits, ...(this.dismissedFailures.length ? { dismissedFailures: this.dismissedFailures } : {}), ...(this.plans.length ? { plans: this.plans } : {}), ...(this.transfers.length ? { takeovers: this.transfers } : {}) } satisfies RunsFile));
    return this.chain;
  }
}

const loopText = 'That would make a loop: one of those sessions already waits, through others, for this one.';
