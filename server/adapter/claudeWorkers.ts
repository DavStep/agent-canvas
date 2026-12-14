// Claude's SDK exposes the session ID. Its status file identifies the actual process.
// Remember the worker seen handling a prompt, or an exit the SDK witnessed for its UUID.
import type { SessionInterruption } from '../../shared/types.ts';
import type { RecentSession } from '../engines/recent.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';
import { whichAlive, type Probe } from './liveness.ts';
import type { RawSession } from './sessionFiles.ts';

interface Worker { pid: number; procStart: string | null; promptAt: number }
interface Evidence { workers: Record<string, Worker>; losses: Record<string, SessionInterruption> }
const empty = (): Evidence => ({ workers: {}, losses: {} });
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function isEvidence(v: unknown): v is Evidence {
  return record(v) && record(v.workers) && record(v.losses)
    && Object.values(v.workers).every(w => record(w) && Number.isSafeInteger(w.pid) && Number.isFinite(w.promptAt)
      && (w.procStart === null || typeof w.procStart === 'string'))
    && Object.values(v.losses).every(i => record(i) && typeof i.turnId === 'string' && typeof i.reason === 'string'
      && Number.isFinite(i.at) && (i.kind === 'error' || i.kind === 'killed') && i.resetsAt === null);
}

export class ClaudeWorkers {
  readonly surviving = new Set<string>();
  private readonly workers: Map<string, Worker>;
  private readonly losses: Map<string, SessionInterruption>;
  private saving: Promise<void> = Promise.resolve();

  private dirty = false;
  private retryAt = 0;
  private backoff = 1000;

  constructor(private readonly file: string | null = null, evidence = empty(), private readonly now = Date.now) {
    this.workers = new Map(Object.entries(evidence.workers));
    this.losses = new Map(Object.entries(evidence.losses));
  }

  static async load(file: string): Promise<ClaudeWorkers> {
    return new ClaudeWorkers(file, await loadJson(file, empty(), isEvidence));
  }

  observe(losses?: Map<string, SessionInterruption>): void {
    for (const [id, loss] of losses ?? []) {
      if (!loss.turnId || this.losses.get(id) === loss) continue;
      this.losses.set(id, loss);
      this.save();
    }
  }

  private save(): void {
    const file = this.file;
    if (!file) return;
    // Evidence supports discovery. A failed write must never prevent the next poll publishing.
    this.dirty = true;
    this.saving = this.saving.then(async () => {
      if (!this.dirty || this.now() < this.retryAt) return;
      this.dirty = false;
      try {
        await saveJsonAtomic(file, {
          workers: Object.fromEntries(this.workers), losses: Object.fromEntries(this.losses),
        });
        this.retryAt = 0;
        this.backoff = 1000;
      } catch (err) {
        this.dirty = true;
        this.retryAt = this.now() + this.backoff;
        this.backoff = Math.min(60_000, this.backoff * 2);
        console.error(err);
      }
    });
  }

  flush(): Promise<void> { return this.saving; }

  witnessed(r: RecentSession): SessionInterruption | undefined {
    const loss = this.losses.get(r.id);
    if (!loss || !r.promptId) return;
    if (loss.turnId === r.promptId && r.interruption?.kind === 'killed') return loss;
    if ((loss.turnId === r.promptId && r.completedAt !== undefined) || (r.promptId !== loss.turnId && (r.lastPromptAt ?? 0) > loss.at)) {
      this.losses.delete(r.id);
      this.save();
    }
  }

  async reconcile(entries: Iterable<{ raw: RawSession; tail: { lastPromptAt?: number } | null }>, recent: readonly RecentSession[],
    probe: Probe, dead: readonly RawSession[]): Promise<Set<string>> {
    let changed = false;
    const live = new Set<string>();
    for (const { raw, tail } of entries) {
      live.add(raw.sessionId);
      if (raw.status === 'idle' || tail?.lastPromptAt === undefined) continue;
      const prev = this.workers.get(raw.sessionId);
      if (prev?.pid === raw.pid && prev.procStart === raw.procStart && prev.promptAt === tail.lastPromptAt) continue;
      this.workers.set(raw.sessionId, { pid: raw.pid, procStart: raw.procStart, promptAt: tail.lastPromptAt });
      changed = true;
    }

    // A status file left by a dead process can also establish ownership on the first
    // launch of this version, provided the worker reported activity during this prompt.
    const deadById = new Map(dead.filter(raw => ['busy', 'waiting', 'shell'].includes(raw.status)).map(raw => [raw.sessionId, raw]));
    const uncertain = new Set<string>();
    const known = [];
    for (const r of recent) {
      if (live.has(r.id)) continue;
      if (r.interruption?.kind === 'killed') {
        const lastWorker = deadById.get(r.id);
        if (lastWorker && r.lastPromptAt !== undefined && lastWorker.startedAt <= r.lastPromptAt && r.lastPromptAt <= lastWorker.statusUpdatedAt) {
          const prior = this.workers.get(r.id);
          if (prior?.pid !== lastWorker.pid || prior.promptAt !== r.lastPromptAt || prior.procStart !== lastWorker.procStart) {
            this.workers.set(r.id, { pid: lastWorker.pid, procStart: lastWorker.procStart, promptAt: r.lastPromptAt });
            changed = true;
          }
          continue;
        }
        const w = this.workers.get(r.id);
        if (w && w.promptAt === r.lastPromptAt) known.push({ id: r.id, ...w });
        else uncertain.add(r.id);
      } else if (!r.interruption && r.completedAt !== undefined && this.workers.delete(r.id)) changed = true;
    }
    const alive = await whichAlive(known, probe);
    this.surviving.clear();
    known.forEach((w, i) => { if (alive[i]) this.surviving.add(w.id); });
    if (changed || (this.dirty && this.now() >= this.retryAt)) this.save();
    await this.saving;
    return uncertain;
  }
}
