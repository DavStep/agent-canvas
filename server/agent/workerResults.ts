// A result belongs to a marked submission. A newer answer in the same chat is never substituted.
import type { UpdateTarget } from '../../shared/activation.ts';
import type { UpdateRun } from '../../electron/appUpdate.ts';
import { followActivation, updateLaunch } from './activation.ts';
import { assignmentPrompt, coordinationNote } from './assignmentPrompt.ts';
import type { AssignmentEvidence, AssignmentQueue, WorkerAssignment } from '../../shared/types.ts';
import { markSubmission, submissionKey, operationTitle, isOperation, type OperationRef } from '../../shared/operations.ts';
export { submissionKey } from '../../shared/operations.ts';
import { finalAnswer } from '../../shared/finalAnswer.ts';
import { toolStep } from '../../shared/turnOutcomes.ts';
import { assignmentEvidence, walkthroughPassed } from './assignmentEvidence.ts';
import { declaredOutcome } from '../../shared/outcome.ts';
import type { TaskUpdate } from '../engines/engine.ts';
import { randomUUID } from 'node:crypto';
import { loadJson, saveJsonAtomic } from '../persist.ts';
import type { ChatState } from '../../shared/chat.ts';

export type WorkerOutcome = 'finished' | 'blocked' | 'stopped' | 'interrupted' | 'permission' | 'unknown';
interface Delivery {
  key: string;
  assignmentId?: string;
  legacyPrompt?: string;
  origin: string;
  worker: string | null;
  at: number;
  evidence?: AssignmentEvidence;
  reason?: string;
  operation?: OperationRef;
  title?: string;
  queue?: AssignmentQueue;
  createKey?: string;
  outcome?: WorkerOutcome;
  delivered?: boolean;
  sent?: boolean;
  superseded?: boolean;
  excerpt?: string;
}
type RecoveredAttempt = Pick<Delivery, 'key' | 'at' | 'legacyPrompt' | 'evidence'> & {
  outcome: 'interrupted' | 'finished' | 'blocked';
};
interface File { deliveries: Delivery[] }
type Send = (text: string) => Promise<string>;
export type Deliver = (origin: string, worker: string | null, text: string, send: Send, key?: string, createKey?: string, queue?: AssignmentQueue, operation?: OperationRef) => Promise<string>;
const MAX = 1024;
const replayInterruption = (text: string) => /^\[Request interrupted by user(?: for tool use)?\]$/.test(text.trim());
function lastPrompt(state: ChatState) {
  return assignmentPrompt(state.items, Infinity, replayInterruption);
}

export function workerResult(state: Pick<ChatState, 'items' | 'turn'>, key: string, interrupted = false, providerStopped = false, dispatchedAt = 0): { outcome: WorkerOutcome; excerpt?: string; evidence?: AssignmentEvidence; final?: { id: string; answer: string; start: number } } | null {
  const index = state.items.findIndex(i => i.kind === 'user' && submissionKey(i.text) === key);
  if (index < 0) return null;
  const prompt = state.items[index]!;
  if (prompt.kind !== 'user' || prompt.queued) return null;
  const turnId = prompt.providerTurnId;
  const rest = state.items.slice(index + 1);
  // Codex history can use second-resolution turn times. A stale or
  // duplicated marker cannot identify a unique submission for this send.
  if (turnId && (prompt.at + 1000 <= dispatchedAt ||
    rest.some(i => i.kind === 'user' && !i.queued && submissionKey(i.text) === key))) return { outcome: 'unknown' };
  const next = rest.findIndex(i => i.kind === 'user' && !i.questionAnswers &&
    !(turnId && turnId === i.providerTurnId && !i.queued && coordinationNote(i.id, i.text)));
  const turn = next < 0 ? rest : rest.slice(0, next);
  const following = next >= 0 ? rest[next] : undefined;
  // ACP cancellation emits the same Stopped notice as a manual Stop. Its
  // interruption flag is authoritative only for the very last turn.
  const replayStop = following?.kind === 'user' && replayInterruption(following.text);
  if (interrupted && (next < 0 || replayStop && !rest.slice(next + 1).some(i => i.kind === 'user'))) return { outcome: 'interrupted' };
  if (replayStop) return { outcome: 'stopped' };
  const stopped = turn.some(i => i.kind === 'notice' && /^(Stopped|Turn (?:was )?stopped)[.!]?$/i.test(i.text));
  if (stopped || (providerStopped && next < 0 && state.turn === 'idle')) return { outcome: 'stopped' };
  const last = turn.at(-1);
  if (last?.kind === 'notice' && last.level === 'error') return { outcome: 'interrupted' };
  if (next < 0 && state.turn === 'running') {
    return turn.some(i => i.kind === 'approval' && i.status === 'pending') ? { outcome: 'permission' } : null;
  }
  if (last?.kind === 'assistant' && /^API Error:/.test(last.text.trim())) return { outcome: 'interrupted' };
  // A second user message can steer an unfinished turn. Only a provider-designated final
  // answer or a previously observed terminal event can settle that older submission.
  const response = turn.slice(turn.findLastIndex(i => i.kind === 'user') + 1);
  const coordinated = turn.some(i => i.kind === 'user' && !i.questionAnswers);
  const parts = finalAnswer(response).filter(i => !i.streaming && !i.commentary && (!coordinated || i.final));
  // A note can precede an approval or a provider loss. Never turn
  // intermediate prose or a later turn's final into its receipt.
  if (next >= 0 && !parts.some(i => i.final)) return { outcome: 'unknown' };
  if (turnId && parts.some(i => i.providerTurnId !== turnId && (coordinated || i.providerTurnId))) return { outcome: 'unknown' };
  const answer = parts.map(i => i.text.trim()).join('\n').trim();
  if (/^(?:API Error:|You've hit your .*limit|Claude AI usage limit reached)/i.test(answer)) return { outcome: 'interrupted' };
  if (answer) {
    const steps = turn.flatMap(i => i.kind === 'tool' ? [toolStep(i)] : []);
    const evidence = assignmentEvidence(answer, steps, parts.at(-1)!.at);
    const activation = updateLaunch(turn.flatMap(i => i.kind === 'tool' && i.tool === 'command' && i.status === 'done' &&
      (i.exitCode === null || i.exitCode === 0) ? [{ command: i.target, output: i.output ?? '', at: i.at }] : []));
    if (activation && evidence) evidence.activation = activation;
    return { outcome: declaredOutcome(answer)?.kind === 'blocked' ? 'blocked' : 'finished',
      evidence,
      final: { id: parts.at(-1)!.id, answer, start: prompt.at }, excerpt: answer.length > 650 ? answer.slice(0, 649) + '…' : answer };
  }
  // Another submission can steer the same turn. Without its own final answer this one's outcome is unknown.
  return next >= 0 ? { outcome: 'unknown' } : null;
}

export class WorkerResults {
  private working = new Map<string, string>();
  private writes = Promise.resolve();
  private posting = new Map<string, Promise<void>>();
  // A newly created worker may finish before start() returns its authoritative card id.
  private early = new Map<string, Set<string>>();
  private sending = new Map<string, Promise<string>>();
  // The first refresh can finish after the scheduler has already started new deliveries.
  private readonly startup: Set<Delivery>;
  constructor(private file: string | null, private rows: Delivery[], private readonly deps: {
    artifactDir?(worker: string): string;
    changed?(): void;
    read(worker: string, keys: readonly string[]): Promise<{ state: ChatState; interrupted: boolean; stopped?: boolean; uncertain?: boolean }>;
    post(origin: string, worker: string, key: string, outcome: WorkerOutcome, excerpt?: string): Promise<void>;
  }) {
    this.startup = new Set(rows.filter(row => row.worker && !row.delivered));
  }
  static async open(file: string | null, deps: WorkerResults['deps']) {
    const data = file ? await loadJson<File>(file, { deliveries: [] }, (v): v is File => !!v && Array.isArray((v as File).deliveries)) : { deliveries: [] };
    return new WorkerResults(file, data.deliveries.filter(r => r && typeof r.key === 'string' && typeof r.origin === 'string' && Number.isFinite(r.at) && Date.now() - r.at < 35 * 86400000).slice(-MAX), deps);
  }
  assignments(): WorkerAssignment[] {
    // One logical assignment per plan link. Each attempt retains its own immutable
    // marker, result and notification, even if a previous post finishes late.
    const current = new Map<string, WorkerAssignment>();
    for (const row of this.rows) {
      if (!row.sent || !row.worker) continue;
      const id = row.assignmentId ?? row.key;
      current.set(id, {
        id, origin: row.origin, worker: row.worker, at: row.at,
        ...(row.assignmentId && { attemptId: row.key }),
        ...(row.evidence && { evidence: row.evidence }),
        ...(row.superseded && { superseded: true }),
        ...(this.working.get(row.worker) === row.key && { working: true }),
        ...(row.reason && { reason: row.reason }),
        ...(isOperation(row.operation) && { operation: row.operation }),
        ...(row.title && { title: row.title }),
        ...(row.queue && { queue: row.queue }),
        outcome: row.outcome ?? (row.superseded ? 'unknown' : 'pending'),
      });
    }
    return [...current.values()];
  }
  // Only the owner Continue action passes through here. Replayed ACP history
  // may end with Claude's synthetic interruption line after the marked user.
  async resume(worker: string, state: ChatState, text: string, send: Send) {
    const last = lastPrompt(state);
    if (state.turn === 'running' || this.rows.some(r => r.worker === worker && this.sending.has(r.key))) {
      throw new Error('This worker is already starting.');
    }
    const prior = this.rows.findLast(r => r.worker === worker && r.sent);
    if (!prior || prior.outcome !== 'interrupted' || prior.evidence || !last
      || !(submissionKey(last.text) === prior.key || (!prior.superseded && prior.legacyPrompt && prior.legacyPrompt === last.text))) return send(text);
    const key = randomUUID();
    const dispatch = this.dispatch(prior.origin, worker, text, send, key, undefined, prior.queue, prior.operation, prior);
    this.sending.set(key, dispatch);
    try { return await dispatch; } finally { this.sending.delete(key); }
  }

  async restoreContinuations(linked: readonly WorkerAssignment[], read: (a: WorkerAssignment) => Promise<RecoveredAttempt | undefined>) {
    for (const a of linked) {
      if (!a.worker.startsWith('acp:') || a.attemptId || a.outcome !== 'interrupted' || a.evidence) continue;
      const prior = this.rows.findLast(r => r.worker === a.worker);
      if (!prior?.delivered || prior.key !== a.id || prior.origin !== a.origin) continue;
      const result = await read(a);
      if (!result || this.rows.findLast(r => r.worker === a.worker) !== prior || this.rows.some(r => r.key === result.key)) continue;
      if (this.rows.length >= MAX) {
        const index = this.rows.findIndex(r => r !== prior && r.delivered);
        if (index < 0) continue;
        this.rows.splice(index, 1);
      }
      // Historical only. The original notification remains in place.
      this.rows.push({ ...result, assignmentId: a.id, origin: a.origin, worker: a.worker, title: a.title,
        operation: a.operation, queue: a.queue, sent: true, delivered: true });
      await this.save();
    }
  }

  private save() {
    this.lastUpdate = undefined;
    this.deps.changed?.();
    if (this.file) this.writes = this.writes.catch(() => {}).then(() => saveJsonAtomic(this.file!, { deliveries: this.rows }));
    return this.writes;
  }
  readonly deliver: Deliver = async (origin, worker, text, send, key = randomUUID(), createKey, queue, operation) => {
    const active = this.sending.get(key);
    if (active) return active;
    const dispatch = this.dispatch(origin, worker, text, send, key, createKey, queue, operation);
    this.sending.set(key, dispatch);
    try { return await dispatch; } finally { this.sending.delete(key); this.early.delete(key); }
  };
  private async dispatch(origin: string, worker: string | null, text: string, send: Send, key: string, createKey?: string, queue?: AssignmentQueue, operation?: OperationRef, prior?: Delivery) {
    let row = this.rows.find(r => r.key === key);
    if (row?.worker && row.sent) return row.worker;
    if (!row) {
      row = { key, origin, worker, at: Date.now(), createKey, title: prior?.title ?? operationTitle(text), ...(prior && { assignmentId: prior.assignmentId ?? prior.key }), ...(operation && { operation }), ...(queue && { queue }) };
      if (this.rows.length >= MAX) {
        const evict = this.rows.findIndex(r => r.delivered || Date.now() - r.at > 35 * 86400000);
        if (evict < 0) throw new Error('Too many outstanding worker result deliveries.');
        this.rows.splice(evict, 1);
      }
      this.rows.push(row);
      await this.save();
    }
    this.startup.delete(row);
    // Keep the sender mark first so the brief still renders compactly.
    let id: string;
    try { id = await send(markSubmission(text, key)); }
    catch (err) { if (!row.sent) this.rows = this.rows.filter(r => r !== row); await this.save(); throw err; }
    row.worker = id;
    row.sent = true;
    await this.save().catch(console.error); // The provider already accepted this send.
    if (this.early.get(key)?.has(id)) {
      try {
        const { state, interrupted, stopped } = await this.deps.read(id, [key]);
        this.observe(id, state, interrupted, stopped);
      } catch (err) { console.error(err); }
    }
    return id;
  }
  retryOf(origin: string, worker: string, operation: string) {
    const previous = this.rows.findLast(r => r.sent && r.worker === worker && r.origin === origin && r.operation?.id === operation);
    return previous?.outcome && ['blocked','interrupted','stopped'].includes(previous.outcome) ? previous.key : undefined;
  }
  creationReceipt(origin: string, key: string) {
    return this.rows.findLast(r => r.sent && r.origin === origin && r.createKey === key)?.key;
  }
  previousCreate(origin: string, createKey: string): string | undefined {
    return this.rows.findLast(r => r.sent && r.origin === origin && r.createKey === createKey && Date.now() - r.at < 120_000)?.worker ?? undefined;
  }
  // Only an explicit, unambiguous upstream can join a rejection to a worker outcome.
  reference(origin: string, worker: string): string | undefined {
    const matches = this.rows.filter(r => r.origin === origin && r.worker === worker);
    return matches.length === 1 && !matches[0]!.superseded ? matches[0]!.key : undefined;
  }
  private lastUpdate?: string;
  // Reuse the updater watcher. Only hash the archive for the exact
  // request that has just finished, once per launch.
  async followUpdate(run: UpdateRun | null, alive: boolean, readArchive: () => Promise<UpdateTarget | undefined>) {
    const key = JSON.stringify([run, alive]);
    if (key === this.lastUpdate) return;
    this.lastUpdate = key;
    const pending = this.rows.flatMap(row => row.outcome === 'finished' && row.evidence?.activation?.id &&
      row.evidence.activation.phase !== 'confirmed' ? [row.evidence] : []);
    if (!pending.length) return;
    const matching = run?.id && pending.some(e => e.activation!.id === run.id)
      && this.rows.filter(r => r.evidence?.activation?.id === run.id).length === 1;
    const running = run?.phase === 'done' && matching ? await readArchive() : undefined;
    if (key !== this.lastUpdate) return;
    let changed = false;
    for (const evidence of pending) {
      const next = followActivation(evidence.activation!, run, alive, running, Date.now());
      if (next.phase === 'starting') this.lastUpdate = undefined;
      if (JSON.stringify(next) === JSON.stringify(evidence.activation)) continue;
      evidence.activation = next;
      changed = true;
    }
    if (changed) await this.save();
  }

  // Older receipts parsed negated delivery claims as successes. Re-read
  // only their own keyed notice, preserving the original check verdict.
  async restoreDeclarations(answer: (origin: string, worker: string, key: string) => string | undefined) {
    let changed = false;
    for (const row of this.rows) {
      const e = row.evidence;
      if (!row.worker || row.outcome !== 'finished' || !e?.outcome.declared || !e.outcome.where ||
        !['installed', 'released'].includes(e.outcome.where.at)) continue;
      const text = answer(row.origin, row.worker, row.key);
      if (!text) continue;
      const parsed = declaredOutcome(text);
      const header = text.trim().split('\n')[0]!.replace(/[*_`]/g, '');
      const negated = new RegExp('\\b(?:not|never|without)\\s+(?:yet\\s+)?' + e.outcome.where.at + '\\b', 'i');
      if (!parsed || parsed.where || !negated.test(header)) continue;
      delete e.outcome.where;
      if (e.report?.status === 'done') {
        if (e.report.checkPassed) e.report = { status: 'done', word: 'Checks passed', checkPassed: true };
        else delete e.report;
      }
      changed = true;
    }
    if (changed) await this.save();
  }

  async restoreDetails(names: ReadonlyMap<string, { title: string; reason?: string; evidence?: AssignmentEvidence }>) {
    let changed = false;
    for (const row of this.rows) {
      const detail = names.get(row.key);
      if (!detail) continue;
      // Codex indexes completion to the second. A reused key cannot claim an earlier turn.
      const evidence = detail.evidence;
      if (evidence && evidence.completedAt >= Math.floor(row.at / 1000) * 1000
          && (row.outcome === 'finished' || row.outcome === 'unknown')) {
        // Re-evaluate a downgraded declaration only from this linked, completed
        // submission. Keep explicit failures, manual unverified reports and stages.
        const prior = row.evidence;
        const corrected = prior?.outcome.kind === 'unverified' && prior.outcome.note && !prior.walkthroughPassed
          && (!prior.report || prior.report.status === 'done') && evidence.outcome.kind === 'verified'
          && evidence.outcome.declared && JSON.stringify(prior.outcome.where) === JSON.stringify(evidence.outcome.where);
        if (prior && evidence.activation && (!prior.activation || !prior.activation.id && evidence.activation.id)) {
          prior.activation = evidence.activation;
          changed = true;
        }
        if (!row.evidence || corrected || (evidence.walkthroughPassed && !row.evidence.walkthroughPassed)) {
          row.evidence = prior?.activation ? { ...evidence, activation: prior.activation } : evidence;
          changed = true;
        }
        if (row.outcome === 'unknown') {
          row.outcome = row.evidence.outcome.kind === 'blocked' ? 'blocked' : 'finished';
          changed = true;
        }
      }
      if (!row.title) { row.title = detail.title; changed = true; }
      if (!row.reason && row.outcome === 'blocked' && detail.reason) { row.reason = detail.reason; changed = true; }
    }
    if (changed) await this.save();
  }
  operation(key: string, worker: string) { return this.rows.find(r => r.key === key && r.worker === worker)?.operation; }
  worker(key: string) { return this.rows.find(r => r.key === key)?.worker ?? undefined; }
  outcome(key: string): WorkerOutcome | 'pending' | undefined {
    const r = this.rows.findLast(r => r.key === key || r.sent && r.assignmentId === key);
    return r?.delivered || r?.outcome === 'permission' ? r?.outcome : r?.sent ? 'pending' : undefined;
  }
  private trackTurn(worker: string, state: ChatState) {
    const last = lastPrompt(state);
    const marker = last && submissionKey(last.text);
    const key = state.turn === 'running' && marker;
    const current = this.rows.findLast(r => r.worker === worker);
    if (current?.assignmentId && marker && marker !== current.key && this.rows.some(r => r.key === marker)) return;
    if (key === this.working.get(worker) || (!key && !this.working.has(worker))) return;
    if (key) this.working.set(worker, key);
    else this.working.delete(worker);
    this.deps.changed?.();
  }
  // The same engine state that feeds the open chat is available on a terminal update even if the
  // chat is closed. Read a historical page only when recovering outstanding deliveries at startup.
  update(worker: string, u: TaskUpdate, state: ChatState, interrupted: boolean) {
    if (u.op === 'meta' && u.patch.turn === 'idle' && state.turn === 'running') return;
    if (u.op === 'meta' && u.patch.turn || u.op === 'upsert' && u.item.kind === 'user') this.trackTurn(worker, state);
    if (u.op === 'upsert' && u.item.kind === 'user') {
      if (lastPrompt(state)?.id !== u.item.id) return;
      const key = submissionKey(u.item.text);
      // A late echo of a previous marker cannot supersede a newer attempt.
      for (const prior of this.rows) {
        if (prior.key === key && prior.worker === worker) break;
        if (prior.worker === worker && prior.sent && prior.key !== key && !prior.superseded && u.item.at >= prior.at) {
          prior.superseded = true;
          void this.save().catch(console.error);
        }
      }
      return;
    }
    // A Claude result can close an earlier queued submission while the newest one is still pending.
    if (u.op === 'queuedTurns' && u.remaining > 0) return;
    if (!(u.op === 'meta' && u.patch.turn === 'idle' || u.op === 'upsert' && (u.item.kind === 'approval' || u.item.kind === 'notice' && state.turn === 'idle') || u.op === 'queuedTurns')) return;
    for (const row of this.rows) {
      if (row.worker || !this.sending.has(row.key) || !workerResult(state, row.key, interrupted)) continue;
      const seen = this.early.get(row.key) ?? new Set<string>();
      if (seen.size < 16) seen.add(worker);
      this.early.set(row.key, seen);
    }
    this.observe(worker, state, interrupted);
  }
  async recover() {
    const workers = new Set([...this.startup].map(row => row.worker));
    for (const worker of workers) {
      if (!worker) continue;
      try {
        const pending = [...this.startup].filter(row => row.worker === worker && !row.delivered && !this.posting.has(row.key));
        const keys: string[] = [];
        for (const row of pending) {
          if (row.outcome && row.outcome !== 'permission') this.post(row, worker, row.outcome, row.excerpt);
          else keys.push(row.key);
        }
        if (!keys.length) continue;
        const { state, interrupted, stopped, uncertain } = await this.deps.read(worker, keys);
        if (uncertain && !interrupted) continue;
        if (!this.working.has(worker)) this.trackTurn(worker, state);
        // A crash can land between the provider accepting a prompt and the
        // sent flag reaching disk. Only its own marker proves acceptance.
        for (const row of pending) {
          if (!row.sent && state.items.some(i => i.kind === 'user' && !i.queued && submissionKey(i.text) === row.key)) {
            row.sent = true;
            await this.save();
          }
        }
        // An idle history can still end at the preceding turn. Leave missing submissions
        // observable for their own terminal event. Never settle a concurrent send here.
        this.observe(worker, state, interrupted, stopped, pending.filter(row => this.startup.has(row)));
      } catch (err) { console.error(err); }
    }
  }
  private observe(worker: string, state: ChatState, interrupted: boolean, stopped = false, rows = this.rows) {
    for (const row of rows) {
      if (row.worker !== worker || row.delivered || this.posting.has(row.key)) continue;
      const result = row.outcome && row.outcome !== 'permission' ? { outcome: row.outcome, excerpt: row.excerpt } : workerResult(state, row.key, interrupted, stopped, row.at);
      if (!result && row.outcome === 'permission' && !state.items.some(i => i.kind === 'user' && submissionKey(i.text) === row.key)) continue;
      if (!result || result.outcome === 'permission') {
        if (row.outcome !== result?.outcome) { row.outcome = result?.outcome; void this.save().catch(console.error); }
        continue;
      }
      row.outcome = result.outcome;
      row.excerpt = result.excerpt;
      if ('evidence' in result && result.evidence) row.evidence = result.evidence;
      if (result.outcome === 'blocked' && result.excerpt) row.reason = (declaredOutcome(result.excerpt)?.body || result.excerpt).trim().slice(0, 240);
      this.post(row, worker, result.outcome, result.excerpt, 'final' in result ? result.final : undefined);
    }
  }
  private post(row: Delivery, worker: string, outcome: WorkerOutcome, excerpt?: string, final?: { id: string; answer: string; start: number }) {
    if (this.posting.has(row.key)) return;
    const record = async () => {
      if (row.evidence && final && await walkthroughPassed(this.deps.artifactDir?.(worker), final.id, final.answer,
        final.start, row.evidence.completedAt, row.evidence)) row.evidence.walkthroughPassed = true;
      await this.save();
    };
    const write = record().then(() => this.deps.post(row.origin, worker, row.key, outcome, excerpt)).then(async () => {
      row.delivered = true;
      this.startup.delete(row);
      delete row.excerpt;
      await this.save();
    }).catch(console.error).finally(() => { this.posting.delete(row.key); });
    this.posting.set(row.key, write);
  }
  async flush() { await Promise.all(this.posting.values()); await this.writes; }
}
