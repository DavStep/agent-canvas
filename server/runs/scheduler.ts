// Starts queued runs when they are due: on every change of the cards or the queue, and on a slow
// tick (for settle times and freed slots). Each run is sent at most once: it is marked starting,
// and that is on disk, before the send begins; a send that cannot happen yet (its session turned
// busy) waits again, and one that throws fails the run, which then shows blocked.
import type { SendGuard } from '../engines/engine.ts';
import { capacityProjects } from './capacity.ts';
import { WaitTiming } from './waitTiming.ts';
import type { WaitSample } from '../agent/routingMetrics.ts';
import { needsOwner } from '../../shared/attention.ts';
import type { MessageAction, QueuedRun, RunView } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import { evaluate, finished, promptFor } from './evaluate.ts';
import type { RunStore } from './store.ts';

/** Thrown by `launch` when the run cannot be sent yet: it waits again and is tried later. */
export class NotYet extends Error {}

const TICK_MS = 2000;
/** A run whose send was put off is not tried again for this long. */
const NOT_YET_MS = 10_000;

export interface SchedulerDeps {
  store: RunStore;
  linkedPlans?(): import('./evaluate.ts').LinkedPlans;
  /** The cards as the canvas shows them now. */
  sessions(): readonly SessionView[];
  /** Known checkout roots disambiguate old caps saved under folder names. */
  folders?(): string[];
  /** The project orchestrator's card id for a folder, when there is one. */
  orchestrator?(cwd: string): string | null;
  /** Sends the run's prompt (or starts its session, or hands it to the orchestrator); resolves
      with the card id of the session it went to. Throws NotYet to be tried again later. */
  launch(run: QueuedRun, text: string, steer?: SendGuard): Promise<string>;
  cancelled?(run: QueuedRun): boolean;
  /** The text a run sends, when something other than its own prompt decides it (a workflow step's
      template, filled with the answers of the steps before it). */
  compose?(run: QueuedRun, sessions: readonly SessionView[]): string | null;
  now?(): number;
  tickMs?: number;
  /** Keep the current build’s update review reachable after its worker finishes. */
  retain?(run: QueuedRun): boolean;
  onStarted?(run: QueuedRun, at: number, wait: WaitSample): void;
}

export class RunScheduler {
  private readonly timing = new WaitTiming();
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private latest: RunView[] = [];
  private shown = '[]';
  private readonly listeners = new Set<() => void>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly notBefore = new Map<string, number>();
  private queued = false;
  private stopped = false;
  private index?: { signature: string; projects?: ReadonlyMap<string, string> };
  private readonly offStore: () => void;

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? Date.now;
    this.offStore = deps.store.onChange(() => this.poke());
  }

  /** Evaluates now and then on every tick. */
  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => this.poke(), this.deps.tickMs ?? TICK_MS);
    this.timer.unref?.();
    this.poke();
  }

  /** No more sends; resolves once the sends under way have finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.offStore();
    await Promise.allSettled([...this.inFlight]);
    await this.deps.store.flush();
  }

  /** The runs as the canvas and the tools show them, as of the last evaluation. */
  views(): RunView[] { return this.latest; }

  /** Called when the views change. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** Asks for an evaluation soon (several asks in one turn make one). */
  poke(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.tick();
    });
  }

  /** One evaluation: views updated, finished runs retired, due runs sent. Exposed for tests. */
  tick(): void {
    const { store } = this.deps;
    const sessions = this.deps.sessions();
    const now = this.now();
    // Resolve once per set of checkout paths and cap keys, off the hot path. Re-evaluate
    // against the current cards when ready, never dispatch from a stale async snapshot.
    const limits = Object.keys(store.maxRunning());
    if (limits.length && !this.stopped && store.runs().some(r => r.state === 'waiting')) {
      const paths = [...new Set([...(this.deps.folders?.() ?? []), ...sessions.map(s => s.cwd),
        ...store.runs().flatMap(r => r.target.kind === 'session' ? [] : [r.target.cwd])].filter(p => p.startsWith('/')))].sort();
      const signature = JSON.stringify([limits, paths]);
      if (signature !== this.index?.signature) {
        const index: NonNullable<typeof this.index> = { signature };
        this.index = index;
        void capacityProjects(limits, paths).then(projects => {
          if (this.index !== index || this.stopped) return;
          index.projects = projects;
          store.migrateLimits(projects);
          this.poke();
        });
      }
      if (!this.index?.projects) return;
    } else this.index = undefined;
    const planContext = store.runs().some(r => r.state === 'waiting' && r.returnTo && r.after.length)
      ? this.deps.linkedPlans?.() : undefined;
    const result = evaluate({ linkedPlans: planContext, projects: this.index?.projects, runs: store.runs(), takeovers: store.takeovers(), sessions, maxRunning: store.maxRunning(), orchestrator: this.deps.orchestrator, now });
    const ready = this.stopped ? [] : result.ready.filter((id) => !store.changingMessage(id) && (this.notBefore.get(id) ?? 0) <= now);
    // A run put off for now shows queued, not starting.
    const views = result.views.map((v) => (v.status === 'starting' && result.ready.includes(v.id) && !ready.includes(v.id)
      ? { ...v, status: 'queued' as const, reason: 'Waiting to try again' } : v));
    const linked = new Set<string>();
    for (const view of views) {
      if (!view.edges.length || view.status === 'started') continue;
      linked.add(view.id);
      const retry = result.ready.includes(view.id) && !ready.includes(view.id);
      this.timing.observe(view.id, retry ? 'other' : result.phases.get(view.id), now);
    }
    this.timing.keep(linked);
    for (const run of views) {
      if (!run.board || run.board.result || run.status !== 'started') continue;
      const target = sessions.find(s => s.id === run.node);
      if (target && finished(target) && !needsOwner(target) && target.stateSince > (run.startedAt ?? run.createdAt)) {
        store.finishBoard(run.id, target.stateSince, target.lastAnswer);
      }
    }
    this.publish(views);
    if (result.retire.length > 0) store.retire(result.retire.filter(id => !this.deps.retain?.(store.run(id)!)));
    for (const id of ready) {
      const run = store.run(id);
      if (!run || run.state !== 'waiting' || run.messageDraft !== undefined || store.changingMessage(id)) continue;
      const text = this.deps.compose?.(run, sessions) ?? promptFor(run, sessions, result.views.find(v => v.id === id)?.edges);
      const job = this.send(run, text).catch((err: unknown) => {
        process.stderr.write(`agent-canvas: could not save queued run: ${(err as Error).message}\n`);
      });
      this.inFlight.add(job);
      void job.finally(() => this.inFlight.delete(job));
    }
  }

  /** Claim synchronously, before the first await, exactly as a scheduled dispatch does. */
  steer(op: MessageAction, guard: SendGuard): Promise<void> {
    const run = this.deps.store.message(op);
    if (this.stopped || run.messageDraft !== undefined || op.action !== 'steer')
      throw new Error('This message cannot be steered right now.');
    guard('turn');
    const job = this.send(run, run.prompt, guard);
    this.inFlight.add(job);
    const release = () => this.inFlight.delete(job);
    job.then(release, release);
    return job;
  }

  private async send(run: QueuedRun, text: string, steer?: SendGuard): Promise<void> {
    const { store } = this.deps;
    // On disk as starting before anything is sent: a quit now never sends it twice.
    try {
      await store.markStarting(run.id);
    } catch {
      await store.markFailed(run.id, 'Could not save the queue before sending. Check free space and try again.');
      return;
    }
    if (this.deps.cancelled?.(run)) {
      await store.markFailed(run.id, 'The workflow was stopped before sending.');
      return;
    }
    let startedId: string;
    try {
      startedId = await this.deps.launch(run, text, steer);
    } catch (err) {
      if (err instanceof NotYet && steer) {
        // A turn ended or an ask arrived during preparation. No provider submission was made.
        if (run.state === 'failed') await store.markFailed(run.id, run.error ?? err.message);
        else await store.markWaiting(run.id);
      } else if (err instanceof NotYet) {
        this.notBefore.set(run.id, this.now() + NOT_YET_MS);
        await store.markWaiting(run.id);
      } else {
        await store.markFailed(run.id, err instanceof Error ? err.message : String(err));
      }
      return;
    }
    this.notBefore.delete(run.id);
    const at = this.now();
    const wait = this.timing.finish(run.id, run.createdAt, at, startedId);
    try {
      await store.markStarted(run.id, startedId);
    } catch (err) {
      if (!store.takeovers().some(t => t.run === run.id && !t.target)) throw err;
      await store.markFailed(run.id, (err as Error).message);
      return;
    }
    this.deps.onStarted?.(run, at, wait);
  }

  private publish(views: RunView[]): void {
    this.latest = views;
    const shown = JSON.stringify(views);
    if (shown === this.shown) return;
    this.shown = shown;
    for (const cb of [...this.listeners]) {
      try { cb(); } catch (err) { process.stderr.write(`agent-canvas: run view listener failed: ${(err as Error).message}\n`); }
    }
  }
}
