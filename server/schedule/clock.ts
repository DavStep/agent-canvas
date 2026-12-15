// When schedules run, and what each run did. One clock for every schedule: a single timer set to
// the next one due (at most a minute away), and an evaluation on every change of the cards, so no
// card or schedule keeps a timer of its own. See docs/schedules.md.
//
// - A due run goes through the run queue (server/runs) like a message sent by hand: a busy chat
//   gets it after its turn, a project at its max running holds it until a slot frees, and it keeps
//   the chat's own model and permission mode. A new conversation with the canvas agent is the one
//   target the queue does not carry; it starts as the owner's own message to the agent does.
// - While a usage limit holds the target's provider, a due run waits for the reset rather than
//   failing; it then goes once, however many times it came due meanwhile. A run whose last run is
//   still waiting in the queue is skipped, so nothing piles up.
// - A run that came due while the app was closed (or the Mac asleep) goes once, on the next
//   chance, and says it was late; a recurring one then carries on from now.
// - The next time is on disk before a run is sent, so a quit mid-send never sends it twice.
// - Three failed runs in a row pause a recurring schedule, and the owner is told.
import path from 'node:path';
import { continuePrompt, isInterrupted, providerHold, limitReady } from '../../shared/interruption.ts';
import type { Provider } from '../../shared/chat.ts';
import type { QueuedRun, RunBy } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import { localZone, nextCron, shortestGap, parseCron } from '../../shared/schedule/cron.ts';
import {
  FAILURES_TO_PAUSE, isRecurring, RESET_UNAVAILABLE, supportsReset, LATE_MS, MAX_SCHEDULE_PROMPT, MAX_SCHEDULES, MAX_TITLE, MIN_GAP_MS, ROUTINE_IDS,
  type RoutineId, type RoutineInfo, type Schedule, type ScheduleDraft, type ScheduleOp, type ScheduleOutcome, type ScheduleRun,
  type ScheduleState, type ScheduleTarget, type ScheduleView, type ScheduleWhen,
} from '../../shared/schedule/types.ts';
import type { RunDraft } from '../runs/store.ts';
import { RunError } from '../runs/store.ts';
import { ROUTINES } from './routines.ts';
import { newScheduleId, newScheduleRunId, type ScheduleStore } from './store.ts';

/** A refused change, in words for the owner or the agent. */
export class ScheduleError extends Error {}

/** What the clock needs of the run queue (main passes the RunStore). */
export interface ClockRuns {
  queue(draft: RunDraft): QueuedRun;
  run(id: string): QueuedRun | undefined;
  /** Every run, sent ones included (the resume routine checks what it already continued). */
  runs(): readonly QueuedRun[];
  onChange(cb: () => void): () => void;
}

/** The nightly release's checks: a reason to skip it tonight, or the brief for the orchestrator. */
export type ReleaseCheck = { skip: string } | { cwd: string; prompt: string };

export interface ClockDeps {
  store: ScheduleStore;
  runs: ClockRuns;
  /** The canvas's cards. */
  sessions(): readonly SessionView[];
  /** The canvas agent's conversation, when it has one (its limit counts too). */
  agent?(): SessionView | null;
  /** The project orchestrator's card id for a folder. */
  orchestrator?(cwd: string): string | null;
  /** The provider the canvas agent and the orchestrators run on. */
  agentProvider(): Provider;
  /** A new conversation with the canvas agent; resolves with its id. */
  startAgent(prompt: string): Promise<string>;
  publishProcessReport?(): Promise<string | null>;
  /** Starts a reusable workflow for a task (server/workflows); resolves with its first step's queued run. */
  startWorkflow?(req: { cwd: string; workflow: string; task: string; by: RunBy }): Promise<{ runId: string; name: string }>;
  /** The nightly release's checks (git, the ledger, busy sessions); absent where it cannot run. */
  release?(): Promise<ReleaseCheck>;
  /** Why the nightly release cannot run on this copy (not built from a checkout), else null. */
  releaseUnavailable?(): string | null;
  /** One macOS notification for the owner. */
  notify?(title: string, body: string): void;
  now?(): number;
  /** The owner's time zone; the Mac's own when not given. */
  zone?(): string;
  /** false: no timer (the tests call tick()). */
  timers?: boolean;
}

/** At most this long between evaluations, so a limit that lifts or a card that goes is noticed. */
const HEARTBEAT_MS = 60_000;

type Result = { outcome: ScheduleOutcome; detail: string; runId?: string; sessionId?: string };

const firstLine = (text: string, max: number): string => {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const base = (cwd: string): string => path.basename(cwd) || cwd;

export class ScheduleClock {
  private readonly now: () => number;
  private readonly zone: () => string;
  private timer: NodeJS.Timeout | null = null;
  private readonly firing = new Set<string>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private offRuns: (() => void) | null = null;
  private offStore: (() => void) | null = null;
  private stopped = false;
  private poked = false;
  /** Continues queued by the limit-reset watch while the resume routine is on, to record as one run. */
  private resumed: QueuedRun[] = [];

  constructor(private readonly deps: ClockDeps) {
    this.now = deps.now ?? Date.now;
    this.zone = deps.zone ?? localZone;
  }

  start(): void {
    if (this.offRuns) return;
    this.offRuns = this.deps.runs.onChange(() => this.reconcile());
    this.offStore = this.deps.store.onChange(() => { for (const cb of [...this.listeners]) cb(); });
    this.reconcile();
    void this.tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.offRuns?.();
    this.offStore?.();
    await Promise.allSettled([...this.inFlight]);
    await this.deps.store.flush();
  }

  /** The clock's time and the owner's zone, for the tools' words. */
  nowMs(): number { return this.now(); }
  timeZone(): string { return this.zone(); }

  /** Called when the schedules change (for the page). */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** Asks for an evaluation soon (the cards changed); several in one turn make one. */
  poke(): void {
    if (this.poked || this.stopped) return;
    this.poked = true;
    queueMicrotask(() => { this.poked = false; void this.tick(); });
  }

  // ── Changes ────────────────────────────────────────────────────────────────────────────────

  create(draft: ScheduleDraft, by: RunBy, routine?: RoutineId): Schedule {
    if (this.deps.store.all().length >= MAX_SCHEDULES) throw new ScheduleError(`At most ${MAX_SCHEDULES} schedules.`);
    const prompt = draft.prompt.trim();
    if (!routine) {
      if (prompt === '') throw new ScheduleError('A schedule needs a message: what to send when it runs.');
      if (draft.target.kind === 'routine') throw new ScheduleError('Routines are turned on in Settings → Routines.');
    }
    if (prompt.length > MAX_SCHEDULE_PROMPT) throw new ScheduleError('That message is too long.');
    this.checkTarget(draft.target);
    this.checkTrigger(draft.target, draft.when);
    const now = this.now();
    const nextAt = this.firstAt(draft.when, now);
    const title = (draft.title?.trim() || (routine ? ROUTINES[routine].title : firstLine(prompt, 60))).slice(0, MAX_TITLE);
    const schedule: Schedule = {
      id: newScheduleId(), title, target: draft.target, prompt, when: draft.when, paused: draft.paused ?? false, by,
      createdAt: now, updatedAt: now, nextAt, done: false, failures: 0, history: [],
      ...(routine ? { routine } : {}),
      ...(draft.when.kind === 'limitReset' && this.heldFor(this.providerOf(draft.target, routine)) ? { armedAt: now } : {}),
    };
    this.deps.store.add(schedule);
    this.poke();
    return schedule;
  }

  update(id: string, change: { title?: string; prompt?: string; when?: ScheduleWhen; target?: ScheduleTarget }): Schedule {
    const s = this.must(id);
    const patch: Partial<Schedule> = { updatedAt: this.now() };
    if (change.title !== undefined) {
      const title = change.title.trim();
      if (title === '') throw new ScheduleError('A schedule needs a name.');
      patch.title = title.slice(0, MAX_TITLE);
    }
    if (change.prompt !== undefined) {
      const prompt = change.prompt.trim();
      if (prompt === '' && !s.routine) throw new ScheduleError('A schedule needs a message.');
      if (prompt.length > MAX_SCHEDULE_PROMPT) throw new ScheduleError('That message is too long.');
      if (s.routine && s.target.kind === 'routine') throw new ScheduleError('This routine sends its own message.');
      patch.prompt = prompt;
    }
    if (change.target !== undefined) {
      if (s.routine) throw new ScheduleError('A routine keeps its own target.');
      this.checkTarget(change.target);
      patch.target = change.target;
    }
    if (change.when !== undefined) {
      if (s.routine && change.when.kind !== s.when.kind) throw new ScheduleError('A routine keeps its kind of trigger; change only its time.');
      patch.when = change.when;
      patch.nextAt = this.firstAt(change.when, this.now());
      patch.done = false;
    }
    this.checkTrigger(patch.target ?? s.target, patch.when ?? s.when);
    if (patch.target || patch.when) {
      patch.heldSince = undefined;
      patch.armedAt = undefined;
      if (s.pausedReason === RESET_UNAVAILABLE) patch.pausedReason = undefined;
    }
    const next = this.deps.store.patch(id, patch)!;
    this.poke();
    return next;
  }

  /** Paused: it does not run. Resumed: a recurring one runs next at its next time from now (what
      it missed while paused does not run); a one-off whose time passed runs now. */
  pause(id: string, paused: boolean): Schedule {
    const s = this.must(id);
    if (s.paused === paused) return s;
    const now = this.now();
    const patch: Partial<Schedule> = { paused, updatedAt: now, pausedReason: undefined, heldSince: undefined };
    if (!paused) {
      this.checkTrigger(s.target, s.when);
      patch.failures = 0;
      if (s.when.kind === 'cron') patch.nextAt = nextCron(s.when.cron, now, this.zone());
    }
    const next = this.deps.store.patch(id, patch)!;
    this.poke();
    return next;
  }

  remove(id: string): void {
    this.must(id);
    this.deps.store.remove(id);
  }

  /** Runs it now, whatever its time: through the queue (so the cap and a busy chat still hold it),
      but not held for a usage limit, as a message sent by hand is not. Its next time stays. */
  async runNow(id: string): Promise<ScheduleRun> {
    const s = this.must(id);
    if (this.firing.has(id)) throw new ScheduleError('It is running now.');
    return this.fire(s, { dueAt: this.now(), manual: true, waited: false });
  }

  /** A routine's switch. On: made from its template the first time, resumed after that. Off: paused. */
  setRoutine(id: RoutineId, on: boolean): Schedule | null {
    const existing = this.deps.store.all().find((s) => s.routine === id);
    if (!on) return existing ? this.pause(existing.id, true) : null;
    const why = id === 'nightly-release' ? this.deps.releaseUnavailable?.() ?? (this.deps.release ? null : 'Not available here.') : null;
    if (why) throw new ScheduleError(why);
    if (existing) return this.pause(existing.id, false);
    const t = ROUTINES[id];
    return this.create({ title: t.title, target: t.target, prompt: t.prompt, when: t.when }, 'owner', id);
  }

  apply(op: ScheduleOp, by: RunBy): Promise<unknown> | unknown {
    switch (op.type) {
      case 'create': return this.create(op.draft, by);
      case 'update': { const { type: _t, id, ...change } = op; return this.update(id, change); }
      case 'pause': return this.pause(op.id, op.paused);
      case 'runNow': return this.runNow(op.id);
      case 'delete': return this.remove(op.id);
      case 'routine': return this.setRoutine(op.routine, op.on);
    }
  }

  // ── The limit-reset watch's Continues (server/limitResets.ts) ─────────────────────────────

  private resumeOn(): boolean {
    return this.deps.store.all().some((s) => s.routine === 'resume-limit' && !s.paused);
  }

  /** "Continue cut-off sessions automatically" while the resume routine is on, else the owner's setting. */
  limitChoice<C extends string>(choice: C): C | 'continue' {
    return this.resumeOn() ? 'continue' : choice;
  }

  /** A Continue the limit-reset watch queued: recorded on the resume routine (one run per reset). */
  limitQueued(run: QueuedRun): QueuedRun {
    if (!this.resumeOn()) return run;
    this.resumed.push(run);
    if (this.resumed.length === 1) queueMicrotask(() => this.recordResumed());
    return run;
  }

  private recordResumed(): void {
    const runs = this.resumed;
    this.resumed = [];
    const s = this.deps.store.all().find((x) => x.routine === 'resume-limit');
    if (!s || runs.length === 0) return;
    const now = this.now();
    const first = runs[0]!;
    this.deps.store.record(s.id, {
      id: newScheduleRunId(), dueAt: now, at: now, late: false, manual: false, waitedForLimit: true, outcome: 'queued',
      detail: this.continuingWords(runs), runId: first.id, ...(first.target.kind === 'session' ? { sessionId: first.target.id } : {}),
    });
    this.reconcile();
  }

  private continuingWords(runs: QueuedRun[]): string {
    const names = runs.map((r) => (r.target.kind === 'session' ? this.cardName(r.target.id) : 'a chat'));
    return `Continuing ${names.length === 1 ? names[0] : `${names.length} chats: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`}`;
  }

  // ── Views ──────────────────────────────────────────────────────────────────────────────────

  views(): ScheduleView[] {
    return this.deps.store.all().map((s) => {
      const held = s.routine === 'resume-limit' ? null : this.heldFor(this.providerOf(s.target, s.routine));
      const waiting = !s.paused && !s.done && ((s.heldSince !== undefined && held !== null) || (s.when.kind === 'limitReset' && held !== null));
      return {
        ...s,
        node: this.nodeOf(s.target),
        targetLabel: this.targetLabel(s),
        status: s.paused ? 'paused' : s.done ? 'done' : waiting ? 'waiting-limit' : 'scheduled',
        ...(held !== null ? { limitResetsAt: held.resetsAt } : {}),
      } satisfies ScheduleView;
    });
  }

  routines(): RoutineInfo[] {
    return ROUTINE_IDS.map((id) => {
      const t = ROUTINES[id];
      const s = this.deps.store.all().find((x) => x.routine === id);
      const unavailable = id === 'nightly-release' ? this.deps.releaseUnavailable?.() ?? (this.deps.release ? null : 'Not available here.') : null;
      return { id, title: t.title, description: t.description, scheduleId: s?.id ?? null, unavailable };
    });
  }

  state(): ScheduleState {
    return { schedules: this.views(), routines: this.routines(), zone: this.zone() };
  }

  // ── The clock ──────────────────────────────────────────────────────────────────────────────

  /** One evaluation: due runs go (or wait for a limit), the timer is set for the next. Resolves
      when the runs it started have been recorded. Exposed for tests. */
  async tick(): Promise<void> {
    if (this.stopped) return;
    const now = this.now();
    const jobs: Promise<unknown>[] = [];
    const resume = this.deps.store.all().find((s) => s.routine === 'resume-limit' && !s.paused);
    // Chats whose limit reset after the routine was switched on, also while the app was closed.
    if (resume) for (const run of this.continueCutOff(resume.updatedAt)) this.limitQueued(run);
    for (const s of this.deps.store.all()) {
      if (s.paused || s.done || this.firing.has(s.id) || s.routine === 'resume-limit') continue;
      // Old versions accepted reset schedules for targets without a single provider.
      if (!this.validTrigger(s.target, s.when)) {
        this.deps.store.patch(s.id, { paused: true, pausedReason: RESET_UNAVAILABLE, armedAt: undefined });
        continue;
      }
      const held = this.heldFor(this.providerOf(s.target, s.routine));
      if (s.when.kind === 'limitReset') {
        if (held !== null) {
          if (s.armedAt === undefined) this.deps.store.patch(s.id, { armedAt: now });
          continue;
        }
        if (s.armedAt === undefined) continue;
        jobs.push(this.fire(s, { dueAt: now, manual: false, waited: true }));
        continue;
      }
      if (s.nextAt === null || s.nextAt > now) continue;
      if (held !== null) {
        if (s.heldSince === undefined) this.deps.store.patch(s.id, { heldSince: now });
        continue;
      }
      jobs.push(this.fire(s, { dueAt: s.nextAt, manual: false, waited: s.heldSince !== undefined }));
    }
    this.arm();
    await Promise.allSettled([...jobs, ...this.inFlight]);
  }

  /** The one timer: to the next due run, at most a heartbeat away. */
  private arm(): void {
    if (this.deps.timers === false || this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    const now = this.now();
    let next = now + HEARTBEAT_MS;
    for (const s of this.deps.store.all()) {
      if (s.paused || s.done || this.firing.has(s.id)) continue;
      if (s.heldSince !== undefined || s.armedAt !== undefined) {
        const held = this.heldFor(this.providerOf(s.target, s.routine));
        next = Math.min(next, held ? held.resetsAt ?? next : now);
      } else if (s.nextAt !== null) next = Math.min(next, s.nextAt);
    }
    this.timer = setTimeout(() => { this.timer = null; void this.tick(); }, Math.max(250, Math.min(HEARTBEAT_MS, next - now + 50)));
    this.timer.unref?.();
  }

  private fire(s: Schedule, how: { dueAt: number; manual: boolean; waited: boolean }): Promise<ScheduleRun> {
    this.firing.add(s.id);
    const job = this.send(s, how).finally(() => this.firing.delete(s.id));
    const settled = job.then(() => {}, () => {});
    this.inFlight.add(settled);
    void settled.finally(() => this.inFlight.delete(settled));
    return job;
  }

  private async send(s: Schedule, how: { dueAt: number; manual: boolean; waited: boolean }): Promise<ScheduleRun> {
    const { store } = this.deps;
    const now = this.now();
    let saveFailed = false;
    // Its next time is on disk before anything is sent: a quit now never sends it twice.
    if (!how.manual) {
      const patch: Partial<Schedule> = { heldSince: undefined, armedAt: undefined };
      if (s.when.kind === 'cron') patch.nextAt = nextCron(s.when.cron, now, this.zone());
      else if (s.when.kind === 'once' || !s.when.repeat) { patch.done = true; patch.nextAt = null; }
      if (patch.nextAt === null && s.when.kind === 'cron') patch.done = true;
      store.patch(s.id, patch);
      try { await store.flush(); } catch { saveFailed = true; }
    }
    const late = !how.manual && !how.waited && now - how.dueAt > LATE_MS;
    let result: Result;
    const last = s.history.find((r) => r.outcome === 'queued' && r.runId);
    const lastRun = last?.runId ? this.deps.runs.run(last.runId) : undefined;
    if (saveFailed) {
      result = { outcome: 'failed', detail: 'Could not save the schedule. Nothing was sent.' };
    } else if (!how.manual && lastRun && (lastRun.state === 'waiting' || lastRun.state === 'starting')) {
      result = { outcome: 'skipped', detail: 'The last run is still waiting in the queue, so this one was skipped.' };
    } else {
      try {
        result = await this.deliver(this.deps.store.get(s.id) ?? s);
      } catch (err) {
        result = { outcome: 'failed', detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
      }
    }
    const run: ScheduleRun = {
      id: newScheduleRunId(), dueAt: how.dueAt, at: now, late, manual: how.manual, ...(how.waited ? { waitedForLimit: true } : {}), ...result,
    };
    const current = store.get(s.id);
    if (!current) return run;
    store.record(s.id, run, this.afterOutcome(current, run.outcome, run.detail));
    // A run sent at once (the canvas agent) or failed is final; a queued one is followed in reconcile.
    if (run.outcome === 'queued') this.reconcile();
    this.arm();
    return run;
  }

  /** Failures in a row, and a recurring schedule's pause after three. */
  private afterOutcome(s: Schedule, outcome: ScheduleOutcome, detail: string): Partial<Schedule> {
    if (outcome === 'sent') return { failures: 0 };
    if (outcome !== 'failed') return {};
    const failures = s.failures + 1;
    if (isRecurring(s.when) && failures >= FAILURES_TO_PAUSE && !s.paused) {
      const reason = `Paused after ${failures} failed runs in a row. Last: ${detail}`;
      this.deps.notify?.(`“${s.title}” paused itself`, `It failed ${failures} times in a row: ${detail}`.slice(0, 240));
      return { failures, paused: true, pausedReason: reason };
    }
    return { failures };
  }

  /** Follows queued runs to sent, failed or cancelled. */
  private reconcile(): void {
    const { store, runs } = this.deps;
    for (const s of store.all()) {
      for (const entry of s.history) {
        if (entry.outcome !== 'queued' || !entry.runId) continue;
        const r = runs.run(entry.runId);
        const current = store.get(s.id)!;
        if (!r) {
          store.updateRun(s.id, entry.id, { outcome: 'cancelled', detail: 'Taken out of the queue before it was sent.' });
        } else if (r.state === 'started') {
          const sent = r.startedId ?? entry.sessionId;
          store.updateRun(s.id, entry.id, { outcome: 'sent', detail: this.sentWords(entry.detail), ...(sent ? { sessionId: sent } : {}) },
            this.afterOutcome(current, 'sent', ''));
        } else if (r.state === 'failed') {
          const detail = r.error ?? 'It could not be sent.';
          store.updateRun(s.id, entry.id, { outcome: 'failed', detail }, this.afterOutcome(current, 'failed', detail));
        }
      }
    }
  }

  private sentWords(queued: string): string {
    return queued.replace(/^Queued for /, 'Sent to ').replace(/^Queued: /, '').replace(/^Handing to /, 'Handed to ').replace(/^Starting /, 'Started ');
  }

  // ── Delivering ─────────────────────────────────────────────────────────────────────────────

  private async deliver(s: Schedule): Promise<Result> {
    const by = s.by;
    const t = s.target;
    switch (t.kind) {
      case 'session': return this.toSession(t.id, s.prompt, by, t.chatKind);
      case 'project': return this.toProject(t.cwd, s.prompt, by);
      case 'new': {
        const run = this.queue({ target: { ...t }, after: [], prompt: s.prompt, by });
        return { outcome: 'queued', detail: `Starting a new chat in ${base(t.cwd)}`, runId: run.id };
      }
      case 'agent': {
        const id = await this.deps.startAgent(s.prompt);
        return { outcome: 'sent', detail: 'Sent to the canvas agent', sessionId: id };
      }
      case 'workflow': {
        if (!this.deps.startWorkflow) throw new ScheduleError('Workflows are not available here.');
        const started = await this.deps.startWorkflow({ cwd: t.cwd, workflow: t.workflow, task: s.prompt, by });
        return { outcome: 'queued', detail: `Starting the workflow “${started.name}” in ${base(t.cwd)}`, runId: started.runId };
      }
      case 'routine': return this.routine(s);
    }
  }

  private toSession(id: string, prompt: string, by: RunBy, chatKind?: import('../../shared/chatKind.ts').ChatKind): Result {
    const card = this.deps.sessions().find((c) => c.id === id);
    if (!card) throw new ScheduleError('The chat is no longer on the canvas.');
    let run: QueuedRun;
    try {
      // A run for the chat as its own work: the project's max running holds it.
      run = this.deps.runs.queue({ target: { kind: 'session', id, ...(chatKind && { chatKind }) }, after: [], prompt, by });
    } catch (err) {
      if (!(err instanceof RunError)) throw err;
      // The chat already waits on other chats: this goes in its message queue, after that.
      run = this.queue({ target: { kind: 'session', id, ...(chatKind && { chatKind }) }, after: [], prompt, by, message: true, scheduled: true });
    }
    return { outcome: 'queued', detail: `Queued for ${this.cardName(id)}`, runId: run.id, sessionId: id };
  }

  private toProject(cwd: string, prompt: string, by: RunBy): Result {
    const run = this.queue({ target: { kind: 'handoff', cwd, provider: null, model: null, mode: null }, after: [], prompt, by });
    const orch = this.deps.orchestrator?.(cwd) ?? null;
    return { outcome: 'queued', detail: `Handing to the orchestrator of ${base(cwd)}`, runId: run.id, ...(orch ? { sessionId: orch } : {}) };
  }

  private async routine(s: Schedule): Promise<Result> {
    switch (s.routine) {
      case 'process-report': {
        if (!this.deps.publishProcessReport) throw new ScheduleError('Process reports are unavailable.');
        const report = await this.deps.publishProcessReport();
        return report ? { outcome: 'sent', detail: report } : { outcome: 'skipped', detail: 'No reportable activity yet, or usage is still loading.' };
      }
      case 'resume-limit': {
        const runs = this.continueCutOff(null);
        if (runs.length === 0) return { outcome: 'skipped', detail: 'No chat is waiting on a usage limit that has reset.' };
        const first = runs[0]!;
        return { outcome: 'queued', detail: this.continuingWords(runs), runId: first.id, ...(first.target.kind === 'session' ? { sessionId: first.target.id } : {}) };
      }
      case 'nightly-release': {
        if (!this.deps.release) throw new ScheduleError(this.deps.releaseUnavailable?.() ?? 'The nightly release is not available here.');
        const check = await this.deps.release();
        if ('skip' in check) return { outcome: 'skipped', detail: check.skip };
        return this.toProject(check.cwd, check.prompt, 'owner');
      }
      default:
        throw new ScheduleError('This routine has nothing to do.');
    }
  }

  /**
   * The resume routine's work: a Continue, through the run queue, for each chat on the canvas a
   * usage limit cut off whose limit has reset (`since`: only limits still holding at that time, or
   * hit after it; null: every one, for Run now). Each goes as its own run for the chat, so each
   * project's max running decides how many start at once and the rest wait their turn. A chat
   * already continued after its interruption, or with a run waiting, is left alone, so a card that
   * has not caught up yet is never continued twice; one another app holds waits for the owner there.
   */
  private continueCutOff(since: number | null): QueuedRun[] {
    const now = this.now();
    const all = this.deps.runs.runs();
    const runs: QueuedRun[] = [];
    for (const v of this.deps.sessions()) {
      const i = v.interruption;
      if (!i || i.kind !== 'limit' || !isInterrupted(v) || !limitReady(i, now) || v.owner === 'elsewhere') continue;
      if (since !== null && (i.resetsAt ?? i.at) <= since) continue;
      const handled = all.some((r) => r.target.kind === 'session' && r.target.id === v.id && !r.message
        && (r.state !== 'started' || (r.startedAt ?? 0) >= i.at));
      if (handled) continue;
      try {
        runs.push(this.deps.runs.queue({ target: { kind: 'session', id: v.id }, after: [], prompt: continuePrompt(i), by: 'owner' }));
      } catch { /* it waits on other chats already: that run continues it */ }
    }
    return runs;
  }

  private queue(draft: RunDraft): QueuedRun {
    try { return this.deps.runs.queue(draft); } catch (err) {
      throw err instanceof RunError ? new ScheduleError(err.message) : err;
    }
  }

  // ── Limits, targets, words ─────────────────────────────────────────────────────────────────

  /** The provider a target's work runs on, for its usage limit; null when no known limit applies. */
  private providerOf(t: ScheduleTarget, routine?: RoutineId): Provider | null {
    switch (t.kind) {
      case 'session': {
        const p = this.deps.sessions().find((c) => c.id === t.id)?.provider;
        return p === 'claude' || p === 'codex' ? p : null;
      }
      case 'new': return t.provider === 'acp' ? null : t.provider;
      case 'project': {
        const id = this.deps.orchestrator?.(t.cwd);
        const p = id ? this.deps.sessions().find((c) => c.id === id)?.provider : undefined;
        return p === 'claude' || p === 'codex' ? p : this.deps.agentProvider();
      }
      case 'agent': return this.deps.agentProvider();
      // Each step's own provider: the workflow runner holds a step while its limit holds.
      case 'workflow': return null;
      case 'routine': return routine === 'nightly-release' ? this.deps.agentProvider() : null;
    }
  }

  /** A usage limit holding this provider now, and when it resets (the latest known), or null. */
  private heldFor(provider: Provider | null): { resetsAt: number | null } | null {
    return providerHold(provider, this.deps.sessions(), this.now(), this.deps.agent?.());
  }

  private validTrigger(target: ScheduleTarget, when: ScheduleWhen): boolean {
    if (when.kind !== 'limitReset') return true;
    const provider = target.kind === 'session' ? this.deps.sessions().find(s => s.id === target.id)?.provider : undefined;
    return supportsReset(target, provider);
  }

  private checkTrigger(target: ScheduleTarget, when: ScheduleWhen): void {
    if (!this.validTrigger(target, when)) throw new ScheduleError(RESET_UNAVAILABLE);
  }

  private checkTarget(t: ScheduleTarget): void {
    if (t.kind === 'session' && !this.deps.sessions().some((c) => c.id === t.id)) throw new ScheduleError(`No chat on the canvas has the id ${t.id}.`);
    if ((t.kind === 'project' || t.kind === 'new' || t.kind === 'workflow') && !path.isAbsolute(t.cwd)) throw new ScheduleError('Give the folder as an absolute path.');
  }

  /** The first due time of a new or changed schedule; checks a cron's rhythm and a one-off's time. */
  private firstAt(when: ScheduleWhen, now: number): number | null {
    if (when.kind === 'once') {
      if (when.at <= now) throw new ScheduleError('That time has passed.');
      return when.at;
    }
    if (when.kind === 'cron') {
      try { parseCron(when.cron); } catch (err) { throw new ScheduleError(`That schedule does not read: ${(err as Error).message}.`); }
      const next = nextCron(when.cron, now, this.zone());
      if (next === null) throw new ScheduleError('That schedule never comes round.');
      if (shortestGap(when.cron, now, this.zone()) < MIN_GAP_MS) throw new ScheduleError('A recurring schedule runs at most every 5 minutes.');
      return next;
    }
    return null;
  }

  private nodeOf(t: ScheduleTarget): string | null {
    if (t.kind === 'session') return t.id;
    if (t.kind === 'project') return this.deps.orchestrator?.(t.cwd) ?? null;
    return null;
  }

  private cardName(id: string): string {
    const name = this.deps.sessions().find((c) => c.id === id)?.name.trim();
    return name ? `“${name}”` : 'a chat no longer on the canvas';
  }

  private targetLabel(s: Schedule): string {
    const t = s.target;
    switch (t.kind) {
      case 'session': return this.cardName(t.id);
      case 'project': return `the orchestrator of ${base(t.cwd)}`;
      case 'new': return `a new ${t.provider === 'acp' ? (t.agent ?? 'ACP') : t.provider === 'codex' ? 'Codex' : 'Claude'} chat in ${base(t.cwd)}`;
      case 'agent': return 'the canvas agent';
      case 'workflow': return `the workflow “${t.workflow}” in ${base(t.cwd)}`;
      case 'routine': return s.routine === 'resume-limit' ? 'the chats a limit cut off' : 'the orchestrator of the app’s checkout';
    }
  }

  private must(id: string): Schedule {
    const s = this.deps.store.get(id);
    if (!s) throw new ScheduleError(`No schedule is ${id}.`);
    return s;
  }
}
