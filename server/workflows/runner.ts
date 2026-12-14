import { holdsTurn } from '../../shared/attention.ts';
import { isOperation } from '../../shared/operations.ts';
// Runs a workflow (docs/workflows.md) on the run queue (server/runs): each step is queued as an
// ordinary planned session, `after` the steps it waits for (`plan:<run id>` until they start), so
// the queue's scheduler starts it, its project's max running holds it, the board draws it as a
// card with its links, and a relaunch picks it up. The runner adds only what a template asks for:
//
// - the step's prompt, filled when it is sent with the task and the answers of the steps before it
//   (`compose`, called by the scheduler);
// - a judgement of each finished step: its answer's "Step result" line says done or failed;
// - a hold on a step whose upstreams the queue counts as finished but the run does not: one waiting
//   for the owner's look, one after a failed, interrupted or stopped step, one while its provider's
//   usage limit holds (RunStore.setHold; the queue shows the hold as the card's wait);
// - the owner's Retry step, Skip step, Continue (after a look) and Stop run.
//
// Its own records (which queued run is which step, each step's verdict) are in
// `<data>/workflow-runs.json`. A step never starts with more than its template allows: Strict or
// Auto, and at most Auto for a run an agent started (the queue starts it through the safety desk
// as the one who queued it).
import { workflowChatKind } from '../../shared/chatKind.ts';
import { randomUUID } from 'node:crypto';
import { parseProviderName } from '../../shared/acp.ts';
import { completedReplacement } from '../../shared/takeover.ts';
import { isInterrupted, providerHold } from '../../shared/interruption.ts';
import { isPlanId, MAX_AFTER, planId, type QueuedRun, type RunBy, type RunHold, type RunView } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import {
  fillPrompt, stepFooter, stepResult, validateWorkflow, withoutResult, MAX_TASK,
  type StepAction, type StepSafety, type StepState, type Workflow, type WorkflowRunOp, type WorkflowRunStatus,
  type WorkflowRunView, type WorkflowStepView,
} from '../../shared/workflows.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';
import { finished, START_GRACE_MS } from '../runs/evaluate.ts';
import { RunError, type RunDraft } from '../runs/store.ts';

export interface StoredStep {
  id: string;
  title: string;
  prompt: string;
  provider: string;
  model: string | null;
  effort: string | null;
  safety: StepSafety;
  after: string[];
  review: boolean;
  done: string;
  /** The queued run of its current attempt. */
  runId: string;
  /** The session it started, once it has. */
  sessionId?: string;
  /** Its session's answers count from this time on (a retry's send); 0 for the first attempt. */
  attemptAt: number;
  takenOverAt?: number;
  /** The attempt checked for cancellation, including when its chat has moved on. */
  stopHandled?: string;
  attempt: number;
  /** The answer it finished with, its "Step result" line left out. */
  answer?: string;
  finished?: boolean;
  /** What it said when it reported a failure, or why it could not run. */
  failure?: string;
  approved?: boolean;
  skipped?: boolean;
}

export interface StoredRun {
  operation?: import('../../shared/operations.ts').OperationRef;
  id: string;
  workflowId: string;
  name: string;
  folder: string;
  task: string;
  by: RunBy;
  createdAt: number;
  stopped?: boolean;
  /** External prerequisites survive removal and requeue of a first step. */
  after?: string[];
  /** The project-knowledge block for the task (server/knowledge), added to each step's prompt. */
  knowledge?: string;
  briefId?: string;
  steps: StoredStep[];
}

interface RunsFile { version: 1; runs: StoredRun[] }

/** What the runner needs of the queue: the RunStore, as main has it. */
export interface RunnerQueue {
  takeoverFor?(source: string): import('../../shared/takeover.ts').WorkerTakeover | undefined;
  queue(draft: RunDraft): QueuedRun;
  run(id: string): QueuedRun | undefined;
  apply(op: import('../../shared/runs.ts').RunOp, by: RunBy): QueuedRun | null;
  setHold(id: string, hold: RunHold | null): void;
  setAfter(id: string, after: string[]): void;
  onChange(cb: () => void): () => void;
}

export interface RunnerDeps {
  /** `<data>/workflow-runs.json`; null keeps them in memory (the demo). */
  file: string | null;
  queue: RunnerQueue;
  /** The queue as the scheduler last evaluated it: each run's status and reason. */
  views(): readonly RunView[];
  sessions(): readonly SessionView[];
  agent?(): SessionView | null;
  /** Stops a step's running turn, as the owner's Stop button does. */
  stopTurn?(sessionId: string, attempt: string): Promise<void>;
  /** A step's session started: its knowledge brief is recorded against it. */
  attachBrief?(briefId: string, sessionId: string): void;
  /** Runs changed: the page is told. */
  changed?(): void;
  now?(): number;
}

export interface StartRequest {
  operation?: import('../../shared/operations.ts').OperationRef;
  workflow: Workflow;
  folder: string;
  task: string;
  by: RunBy;
  /** The most any step gets: 'strict' makes every step Strict. Never more than a step's own. */
  safety?: StepSafety;
  /** Sessions (or plan ids) the whole run waits for before its first steps. */
  after?: string[];
  knowledge?: { block: string; briefId: string | null };
}

/** A refused start or owner action, in words for the owner or the agent. */
export class WorkflowRunError extends Error {}

const KEEP_FINISHED_MS = 7 * 24 * 60 * 60 * 1000;
const log = (m: string): void => { process.stderr.write(`agent-canvas: ${m}\n`); };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function isStep(v: unknown): v is StoredStep {
  return isRecord(v) && isStr(v.id) && isStr(v.title) && isStr(v.prompt) && isStr(v.provider)
    && (v.model === null || isStr(v.model)) && (v.effort === null || isStr(v.effort))
    && (v.safety === 'strict' || v.safety === 'auto') && Array.isArray(v.after) && v.after.every(isStr)
    && typeof v.review === 'boolean' && isStr(v.done) && isStr(v.runId)
    && (v.stopHandled === undefined || isStr(v.stopHandled))
    && typeof v.attemptAt === 'number' && typeof v.attempt === 'number';
}
function isStoredRun(v: unknown): v is StoredRun {
  return isRecord(v) && (v.operation === undefined || isOperation(v.operation)) && isStr(v.id) && isStr(v.workflowId) && isStr(v.name) && isStr(v.folder) && isStr(v.task)
    && (v.by === 'owner' || v.by === 'agent' || v.by === 'orchestrator') && typeof v.createdAt === 'number'
    && (v.after === undefined || (Array.isArray(v.after) && v.after.every(isStr)))
    && Array.isArray(v.steps) && v.steps.every(isStep);
}
const isFile = (v: unknown): v is RunsFile => isRecord(v) && v.version === 1 && Array.isArray(v.runs);

const short = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const quoted = (title: string): string => `“${title}”`;

/** How a step stands now, worked out from its queued run, its session and its own record. */
interface Derived { state: StepState; reason: string; actions: StepAction[]; node: string | null }

export class WorkflowRunner {
  private list: StoredRun[];
  private readonly now: () => number;
  private chain: Promise<void> = Promise.resolve();
  private shown = '';
  private queued = false;
  private readonly stopping = new Map<string, Promise<void>>();
  private readonly offQueue: () => void;

  private constructor(private readonly deps: RunnerDeps, runs: StoredRun[]) {
    this.list = runs;
    this.now = deps.now ?? Date.now;
    this.offQueue = deps.queue.onChange(() => this.poke());
  }

  static async load(deps: RunnerDeps): Promise<WorkflowRunner> {
    if (deps.file === null) return new WorkflowRunner(deps, []);
    const raw = await loadJson<RunsFile>(deps.file, { version: 1, runs: [] }, isFile);
    const now = (deps.now ?? Date.now)();
    const runs = raw.runs.filter((r): r is StoredRun => {
      if (!isStoredRun(r)) { log('workflow-runs.json: dropped a damaged run'); return false; }
      return true;
    });
    const runner = new WorkflowRunner(deps, runs);
    // Old finished runs are forgotten.
    runner.list = runner.list.filter((r) => !(runner.finishedAt(r) !== null && now - runner.finishedAt(r)! > KEEP_FINISHED_MS));
    return runner;
  }

  dispose(): void { this.offQueue(); }

  runs(): readonly StoredRun[] { return this.list; }

  // ── Starting ───────────────────────────────────────────────────────────────────────────────

  /** Queues every step of `workflow` for `task`; the first ones start as the queue allows. */
  start(req: StartRequest): WorkflowRunView {
    const problems = validateWorkflow(req.workflow);
    if (problems.length > 0) throw new WorkflowRunError(`“${req.workflow.name}” cannot run: ${problems[0]!.message}`);
    const task = req.task.trim();
    if (task === '') throw new WorkflowRunError('A workflow runs for a task: say what it is for.');
    if (task.length > MAX_TASK) throw new WorkflowRunError('That task is too long.');
    const id = `wf-${randomUUID().slice(0, 8)}`;
    const run: StoredRun = {
      id, operation: req.operation, workflowId: req.workflow.id, name: req.workflow.name, folder: req.folder, task, by: req.by, createdAt: this.now(),
      ...(req.after?.length ? { after: [...req.after] } : {}),
      ...(req.knowledge?.block ? { knowledge: req.knowledge.block } : {}),
      ...(req.knowledge?.briefId ? { briefId: req.knowledge.briefId } : {}),
      steps: [],
    };
    // Every step first, so each one's prompt knows where it stands; then each is queued in order.
    run.steps = req.workflow.steps.map((step) => ({
      id: step.id, title: step.title, prompt: step.prompt, provider: step.provider, model: step.model, effort: step.effort,
      // No step gets more than its template says, or more than the run was started with.
      safety: req.safety === 'strict' || step.safety === 'strict' ? 'strict' as const : 'auto' as const,
      after: [...step.after], review: step.review, done: step.done, runId: '', attemptAt: 0, attempt: 1,
    }));
    const queuedIds: string[] = [];
    try {
      for (const step of run.steps) {
        const p = parseProviderName(step.provider);
        if (p === null) throw new WorkflowRunError(`${step.provider} is no provider.`);
        const { after } = this.prerequisites(run, step);
        const queued = this.deps.queue.queue({
          target: {
            kind: 'new', chatKind: workflowChatKind(step.id), cwd: req.folder, provider: p.provider, ...(p.provider === 'acp' ? { agent: p.agent } : {}),
            model: step.model, effort: step.effort, mode: null, title: `${step.title}: ${short(task, 48)}`, safety: step.safety,
          },
          after, prompt: this.text(run, step, null), by: req.by, workflow: { run: id, step: step.id },
          // Until the runner has looked, a step after others waits for them in its own words too.
          ...(step.after.length > 0 ? { hold: { status: 'waiting' as const, reason: `Waiting for ${step.after.map((a) => quoted(run.steps.find((s) => s.id === a)!.title)).join(' and ')}` } } : {}),
        });
        queuedIds.push(queued.id);
        step.runId = queued.id;
      }
    } catch (err) {
      // Half a run is no run: what was queued goes again.
      for (const q of queuedIds.reverse()) { try { this.deps.queue.apply({ type: 'cancelRun', id: q }, req.by); } catch { /* gone */ } }
      throw err instanceof RunError ? new WorkflowRunError(err.message) : err;
    }
    this.list = [...this.list, run];
    this.save();
    this.reconcile();
    return this.view(run);
  }

  // ── The prompt a step sends ────────────────────────────────────────────────────────────────

  /** Stop may arrive while the scheduler is saving its starting receipt. */
  cancelled(run: QueuedRun): boolean {
    return !!run.workflow && this.list.some(r => r.id === run.workflow!.run && r.stopped);
  }

  /** For the scheduler: a workflow step's text, filled now; null for any other run. */
  compose(run: QueuedRun): string | null {
    if (!run.workflow) return null;
    const wr = this.list.find((r) => r.id === run.workflow!.run);
    const step = wr?.steps.find((s) => s.id === run.workflow!.step);
    if (!wr || !step) return null;
    return this.text(wr, step, this.deps.sessions());
  }

  private text(run: StoredRun, step: StoredStep, sessions: readonly SessionView[] | null): string {
    const answers: Record<string, string | null> = {};
    const titles: Record<string, string> = {};
    for (const s of run.steps) {
      titles[s.id] = s.title;
      answers[s.id] = s.answer ?? null;
    }
    const filled = fillPrompt(step.prompt, {
      task: run.task, workflow: run.name, folder: run.folder, step: step.title,
      answers: sessions === null ? new Proxy({}, { get: () => '(filled in when this step starts)' }) : answers,
      titles, skipped: new Set(run.steps.filter((s) => s.skipped).map((s) => s.id)), after: step.after,
    });
    const index = Math.max(0, run.steps.findIndex((s) => s.id === step.id));
    const footer = stepFooter({ workflow: run.name, index, total: run.steps.length, title: step.title, done: step.done, retry: step.attempt > 1 });
    const retry = step.attempt > 1 ? 'Try this step again. Its last attempt did not get there; what it was asked:\n\n' : '';
    return [retry + filled, run.knowledge ?? '', footer].filter((p) => p.trim() !== '').join('\n\n');
  }

  // ── Following the steps ────────────────────────────────────────────────────────────────────

  /** Asks for a reconcile soon (several asks in one turn make one). */
  poke(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => { this.queued = false; this.reconcile(); });
  }

  private stopAttempt(step: StoredStep, sessionId: string): void {
    const attempt = step.runId;
    if (!this.deps.stopTurn || step.stopHandled === attempt || this.stopping.has(attempt)) return;
    const job = this.deps.stopTurn(sessionId, attempt).then(() => {
      step.stopHandled = attempt;
      this.save();
      this.publish();
    }).catch((err: unknown) => log(`workflow stop: ${(err as Error).message}`))
      .finally(() => this.stopping.delete(attempt));
    this.stopping.set(attempt, job);
  }

  /** Records what each step's session did, sets each held step's hold, and tells the page. Exposed for tests. */
  reconcile(): void {
    const sessions = this.deps.sessions();
    const byId = new Map(sessions.map((s) => [s.id, s]));
    let dirty = false;
    for (const run of this.list) {
      for (const step of run.steps) {
        if (step.skipped || step.finished || step.failure !== undefined) continue;
        let q = this.deps.queue.run(step.runId);
        const source = step.sessionId ?? q?.startedId;
        const transfer = source && this.deps.queue.takeoverFor?.(source);
        if (transfer) {
          // runs.json owns the commit. Replay it even if the app quit before workflow-runs.json
          // was saved. Never judge a late Claude answer while the owner is moving this step.
          if (!transfer.target) continue;
          step.runId = transfer.run;
          step.sessionId = transfer.target;
          step.provider = 'codex';
          step.attempt++;
          step.takenOverAt = transfer.dispatchAt;
          step.attemptAt = Math.floor(transfer.dispatchAt! / 1000) * 1000 - 1;
          if (run.briefId) this.deps.attachBrief?.(run.briefId, transfer.target);
          dirty = true;
          q = this.deps.queue.run(step.runId);
        }
        // Started: the session it went to is the step's from now on.
        if (q?.state === 'started' && q.startedId && step.sessionId !== q.startedId) {
          step.sessionId = q.startedId;
          if (step.attempt > 1) step.attemptAt = q.startedAt ?? this.now();
          if (run.briefId) this.deps.attachBrief?.(run.briefId, q.startedId);
          dirty = true;
        } else if (q?.state === 'started' && step.attempt > 1 && step.attemptAt === 0) {
          step.attemptAt = q.startedAt ?? this.now();
          dirty = true;
        }
        const s = step.sessionId ? byId.get(step.sessionId) : undefined;
        // A retry not sent yet: the session's answer is still the last attempt's.
        const pendingRetry = q !== undefined && q.state !== 'started';
        if (run.stopped) {
          // A starting receipt has no session until launch returns. Keep the request across
          // relaunch and only interrupt this attempt, even if the same chat is reused.
          if (!pendingRetry && s && (s.state === 'working' || holdsTurn(s))) this.stopAttempt(step, s.id);
          continue;
        }
        if (!s || pendingRetry || !finished(s) || isInterrupted(s) || s.stateSince <= step.attemptAt) continue;
        if (step.takenOverAt !== undefined && !completedReplacement(s, step.takenOverAt)) continue;
        const answer = s.lastAnswer ?? '';
        const verdict = stepResult(s.answerEnd ? `${answer}\n${s.answerEnd}` : answer);
        step.answer = withoutResult(answer).slice(0, 4000);
        if (verdict && !verdict.ok) step.failure = verdict.reason;
        else if (step.takenOverAt !== undefined && s.outcome?.kind === 'blocked') step.failure = 'Codex reported that the task is blocked.';
        else step.finished = true;
        dirty = true;
      }
      // A stopped run takes what is left of it out of the queue.
      if (run.stopped) {
        for (const step of run.steps) {
          const q = this.deps.queue.run(step.runId);
          if (q && (q.state === 'waiting' || q.state === 'failed')) {
            try { this.deps.queue.apply({ type: 'cancelRun', id: q.id }, 'owner'); } catch { /* already gone */ }
          }
        }
      }
    }
    // Holds: decided per step from how the steps it waits for stand.
    const now = this.now();
    for (const run of this.list) {
      const states = this.derive(run, byId);
      for (const step of run.steps) {
        const q = this.deps.queue.run(step.runId);
        if (!q || (q.state !== 'waiting' && q.state !== 'failed')) continue;
        this.deps.queue.setHold(q.id, run.stopped ? { status: 'blocked', reason: 'The workflow was stopped' } : this.holdFor(run, step, states, sessions, now));
      }
    }
    if (dirty) this.save();
    this.publish();
  }

  private holdFor(run: StoredRun, step: StoredStep, states: Map<string, Derived>, sessions: readonly SessionView[], now: number): RunHold | null {
    const { upstream: ups } = this.prerequisites(run, step);
    const cut = ups.find((u) => ['failed', 'interrupted', 'blocked', 'stopped'].includes(states.get(u.id)!.state));
    if (cut) {
      const st = states.get(cut.id)!.state;
      const what = st === 'failed' ? `failed${cut.failure ? `: ${short(cut.failure, 90)}` : ''}` : st === 'interrupted' ? 'was interrupted' : st === 'stopped' ? 'was stopped' : 'is blocked';
      return { status: 'blocked', reason: `Blocked: ${quoted(cut.title)} ${what}` };
    }
    const look = ups.find((u) => states.get(u.id)!.state === 'review');
    if (look) return { status: 'waiting', reason: `Waiting for your look at ${quoted(look.title)}` };
    const open = ups.filter((u) => !['done', 'skipped'].includes(states.get(u.id)!.state));
    if (open.length > 0) return { status: 'waiting', reason: `Waiting for ${open.map((u) => quoted(u.title)).join(' and ')}` };
    const p = parseProviderName(step.provider);
    if (p && p.provider !== 'acp') {
      const held = providerHold(p.provider, sessions, now, this.deps.agent?.());
      if (held) {
        const at = held.resetsAt;
        const name = p.provider === 'codex' ? 'Codex' : 'Claude';
        return { status: 'waiting', reason: `Waiting for the ${name} usage limit to reset${at ? ` (${new Date(at).toTimeString().slice(0, 5)})` : ''}` };
      }
    }
    return null;
  }

  /** Each step's state, reason, actions and card. */
  private derive(run: StoredRun, byId: ReadonlyMap<string, SessionView>): Map<string, Derived> {
    const out = new Map<string, Derived>();
    const views = new Map(this.deps.views().map((v) => [v.id, v]));
    for (const step of run.steps) {
      const q = this.deps.queue.run(step.runId);
      const node = step.sessionId ?? (q ? planId(q.id) : null);
      const set = (state: StepState, reason: string, actions: StepAction[] = []) => out.set(step.id, { state, reason, actions, node });
      if (step.skipped) { set('skipped', 'Skipped'); continue; }
      if (step.finished) {
        if (step.review && !step.approved) set('review', 'Done · waiting for your look', ['approve', 'retry']);
        else set('done', 'Done');
        continue;
      }
      if (step.failure !== undefined) { set('failed', `Failed: ${step.failure}`, ['retry', 'skip']); continue; }
      const s = step.sessionId ? byId.get(step.sessionId) : undefined;
      if (run.stopped) {
        // Keep Stop pending until the launch has settled, even if the first card poll lags.
        const unseen = q?.state === 'started' && this.now() - (q.startedAt ?? q.createdAt) < START_GRACE_MS
          && (!s || s.stateSince <= (q.startedAt ?? q.createdAt));
        if (step.stopHandled !== step.runId && (q?.state === 'starting' || unseen || (s && (s.state === 'working' || holdsTurn(s))))) {
          set('starting', 'Stopping…');
        } else set('stopped', 'Stopped');
        continue;
      }
      if (q && q.state !== 'started') {
        if (q.state === 'failed') { set('failed', `Did not start: ${q.error ?? 'unknown error'}`, ['retry', 'skip']); continue; }
        if (q.state === 'starting') { set('starting', 'Starting…'); continue; }
        const v = views.get(q.id);
        // Its hold is the runner's own word on it (the scheduler's view may be a tick behind);
        // without one, the queue's (queued for a slot, waiting for its upstreams).
        const status = q.hold?.status ?? v?.status ?? 'waiting';
        const reason = q.hold?.reason ?? v?.reason ?? 'Waiting';
        if (step.sessionId && step.attempt > 1) { set('queued', 'Trying again…'); continue; }
        if (status === 'blocked') { set('blocked', reason, ['skip']); continue; }
        set(status === 'queued' ? 'queued' : status === 'starting' ? 'starting' : 'waiting', reason, ['skip']);
        continue;
      }
      if (!step.sessionId) {
        // Taken out of the queue (the owner removed its wait) before it ever started.
        set('failed', 'Taken out of the queue before it started', ['retry', 'skip']);
        continue;
      }
      if (!s) { set('working', 'Its session is not on the canvas'); continue; }
      const transfer = this.deps.queue.takeoverFor?.(s.id);
      if (transfer && !transfer.target) {
        set('waiting', 'Waiting for Codex to accept the handoff'); continue;
      }
      if (isInterrupted(s)) { set('interrupted', s.interruption?.kind === 'limit' ? 'Interrupted by a usage limit' : 'Interrupted', ['retry', 'skip']); continue; }
      if (s.state === 'needs_you' && s.need !== 'reply') { set('needs_you', s.need === 'permission' ? 'Needs your permission' : s.need === 'question' ? 'Has a question for you' : 'Needs you'); continue; }
      set('working', 'Working');
    }
    return out;
  }

  // ── The owner's actions ────────────────────────────────────────────────────────────────────

  apply(op: WorkflowRunOp): WorkflowRunView | null {
    const run = this.list.find((r) => r.id === op.run);
    if (!run) throw new WorkflowRunError('That workflow run is no longer there.');
    if (op.op === 'dismiss') {
      const st = this.view(run).status;
      if (st !== 'done' && st !== 'stopped') throw new WorkflowRunError('Stop the run first: it is still going.');
      this.list = this.list.filter((r) => r !== run);
      this.save();
      this.publish();
      return null;
    }
    if (op.op === 'stop') {
      if (!run.stopped) {
        run.stopped = true;
        this.save();
      }
      this.reconcile();
      return this.view(run);
    }
    if (run.stopped) throw new WorkflowRunError('The run was stopped.');
    const step = run.steps.find((s) => s.id === op.step);
    if (!step) throw new WorkflowRunError('That step is not in the run.');
    const states = this.derive(run, new Map(this.deps.sessions().map((s) => [s.id, s])));
    const now = states.get(step.id)!;
    const want: StepAction = op.op;
    if (!now.actions.includes(want)) throw new WorkflowRunError(`${quoted(step.title)} cannot be ${want === 'approve' ? 'continued' : want === 'retry' ? 'tried again' : 'skipped'} now: it is ${now.reason.toLowerCase()}.`);
    if (op.op === 'approve') step.approved = true;
    else if (op.op === 'skip') this.skip(run, step);
    else this.retry(run, step);
    this.save();
    this.reconcile();
    return this.view(run);
  }

  private retry(run: StoredRun, step: StoredStep): void {
    const q = this.deps.queue.run(step.runId);
    if (q?.state === 'failed') {
      this.deps.queue.apply({ type: 'retryRun', id: q.id }, 'owner');
      step.failure = undefined;
      return;
    }
    if (step.sessionId) {
      // The same session again: it keeps its context, and the steps after it already wait for it.
      const next = this.deps.queue.queue({
        target: { kind: 'session', id: step.sessionId }, after: [], prompt: `Try “${step.title}” again`, by: 'owner',
        workflow: { run: run.id, step: step.id },
      });
      step.runId = next.id;
      step.attempt += 1;
      // Set from the queue once it is sent (reconcile): answers before that are the last attempt's.
      step.attemptAt = 0;
      step.failure = undefined;
      step.finished = false;
      step.approved = false;
      step.answer = undefined;
      return;
    }
    // Never started and gone from the queue: queued again, and the steps after it wait for the new card.
    const old = planId(step.runId);
    const p = parseProviderName(step.provider)!;
    const { after } = this.prerequisites(run, step);
    const next = this.deps.queue.queue({
      target: { kind: 'new', chatKind: workflowChatKind(step.id), cwd: run.folder, provider: p.provider, ...(p.provider === 'acp' ? { agent: p.agent } : {}), model: step.model, effort: step.effort, mode: null, title: `${step.title}: ${short(run.task, 48)}`, safety: step.safety },
      after, prompt: this.text(run, step, null), by: run.by, workflow: { run: run.id, step: step.id },
    });
    step.runId = next.id;
    step.failure = undefined;
    for (const down of this.downstream(run, step.id)) {
      const dq = this.deps.queue.run(down.runId);
      if (dq) this.deps.queue.setAfter(dq.id, dq.after.map((a) => (a === old ? planId(next.id) : a)));
    }
  }

  private skip(run: StoredRun, step: StoredStep): void {
    const q = this.deps.queue.run(step.runId);
    // Use the queue's current ids when available (resolved plans, takeovers or edited links).
    const instead = q?.after ?? this.prerequisites(run, step).after;
    const changes = [];
    for (const down of this.downstream(run, step.id)) {
      const dq = this.deps.queue.run(down.runId);
      if (!dq || (dq.state !== 'waiting' && dq.state !== 'failed')) continue;
      const keep = dq.after.filter(a => a !== step.sessionId && a !== planId(step.runId));
      const after = [...new Set([...keep, ...instead])];
      if (after.length > MAX_AFTER) throw new WorkflowRunError(`Skipping this step would leave more than ${MAX_AFTER} prerequisites.`);
      changes.push({ id: dq.id, after });
    }
    for (const change of changes) this.deps.queue.setAfter(change.id, change.after);
    if (q && (q.state === 'waiting' || q.state === 'failed')) this.deps.queue.apply({ type: 'cancelRun', id: q.id }, 'owner');
    step.skipped = true;
    step.failure = undefined;
  }

  /** Follow skipped steps for both queue links and review holds. Keep the original edges
      intact for prompt expansion, which explains which steps were skipped. */
  private prerequisites(run: StoredRun, step: StoredStep) {
    const seen = new Set<string>();
    const upstream: StoredStep[] = [];
    const after = new Set<string>();
    const visit = (current: StoredStep) => {
      if (!current.after.length) for (const id of run.after ?? []) after.add(id);
      for (const id of current.after) {
        if (seen.has(id)) continue;
        seen.add(id);
        const parent = run.steps.find(s => s.id === id);
        if (!parent) continue;
        if (parent.skipped) visit(parent);
        else {
          upstream.push(parent);
          after.add(parent.sessionId ?? planId(parent.runId));
        }
      }
    };
    visit(step);
    return { upstream, after: [...after] };
  }

  private downstream(run: StoredRun, id: string): StoredStep[] {
    return run.steps.filter(s => !s.skipped && this.prerequisites(run, s).upstream.some(u => u.id === id));
  }

  // ── Views ──────────────────────────────────────────────────────────────────────────────────

  views(): WorkflowRunView[] {
    return this.list.map((r) => this.view(r));
  }

  view(run: StoredRun): WorkflowRunView {
    const byId = new Map(this.deps.sessions().map((s) => [s.id, s]));
    const states = this.derive(run, byId);
    const steps: WorkflowStepView[] = run.steps.map((s, index) => {
      const d = states.get(s.id)!;
      return {
        id: s.id, queueId: s.runId, title: s.title, index, state: d.state, reason: d.reason, node: d.node,
        ...(s.sessionId ? { sessionId: s.sessionId } : {}),
        review: s.review, after: s.after, provider: s.provider, safety: s.safety,
        actions: run.stopped ? [] : d.actions,
      };
    });
    const { status, reason } = this.statusOf(run, steps);
    return { id: run.id, operation: run.operation, workflowId: run.workflowId, name: run.name, folder: run.folder, task: short(run.task, 300), by: run.by, createdAt: run.createdAt, status, reason, steps };
  }

  private statusOf(run: StoredRun, steps: WorkflowStepView[]): { status: WorkflowRunStatus; reason: string } {
    const done = steps.filter((s) => s.state === 'done' || s.state === 'skipped').length;
    if (run.stopped && !steps.some((s) => s.state === 'working' || s.state === 'starting')) return { status: 'stopped', reason: `Stopped after ${done} of ${steps.length} steps` };
    if (done === steps.length) return { status: 'done', reason: `All ${steps.length} steps done` };
    const bad = steps.find((s) => s.state === 'failed' || s.state === 'interrupted');
    if (bad) return { status: 'blocked', reason: `${quoted(bad.title)} ${bad.state === 'failed' ? 'failed' : 'was interrupted'}` };
    const look = steps.find((s) => s.state === 'review');
    if (look) return { status: 'review', reason: `Waiting for your look at ${quoted(look.title)}` };
    const at = steps.filter((s) => s.state === 'working' || s.state === 'needs_you' || s.state === 'starting');
    return { status: 'running', reason: at.length > 0 ? `${at.map((s) => s.title).join(', ')} · ${done} of ${steps.length} done` : `${done} of ${steps.length} done` };
  }

  private finishedAt(run: StoredRun): number | null {
    const st = this.view(run).status;
    return st === 'done' || st === 'stopped' ? run.createdAt : null;
  }

  /** The step a card is (a planned card or a session), with its run. */
  stepOf(node: string): { run: StoredRun; step: StoredStep } | null {
    for (const run of this.list) {
      for (const step of run.steps) {
        if (step.sessionId === node || (isPlanId(node) && planId(step.runId) === node)) return { run, step };
      }
    }
    return null;
  }

  // ── Saving and telling ─────────────────────────────────────────────────────────────────────

  async flush(): Promise<void> {
    await Promise.allSettled(this.stopping.values());
    await this.chain;
  }

  private save(): void {
    if (this.deps.file === null) return;
    const file = this.deps.file;
    this.chain = this.chain.catch(() => {}).then(() => saveJsonAtomic(file, { version: 1, runs: this.list } satisfies RunsFile))
      .catch((err: unknown) => log(`workflow-runs.json not saved: ${(err as Error).message}`));
  }

  private publish(): void {
    const shown = JSON.stringify(this.views());
    if (shown === this.shown) return;
    this.shown = shown;
    try { this.deps.changed?.(); } catch (err) { log(`workflow listener failed: ${(err as Error).message}`); }
  }
}
