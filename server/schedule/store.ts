// The owner's schedules (shared/schedule), kept in schedules.json in the app's data folder so a
// relaunch picks them up again. Only storage lives here: the clock (clock.ts) decides when one is
// due and what a run did. Writes never overlap, and a damaged schedule is dropped alone.
import { randomUUID } from 'node:crypto';
import { isSchedule } from '../../shared/schedule/parse.ts';
import { HISTORY_KEEP, type Schedule, type ScheduleRun } from '../../shared/schedule/types.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';

export interface SchedulesFile { version: 1; schedules: Schedule[] }

const log = (message: string): void => { process.stderr.write(`agent-canvas: ${message}\n`); };
const isFile = (v: unknown): v is { version: 1; schedules: unknown[] } =>
  typeof v === 'object' && v !== null && (v as { version?: unknown }).version === 1 && Array.isArray((v as { schedules?: unknown }).schedules);

export const newScheduleId = (): string => `sch-${randomUUID().slice(0, 8)}`;
export const newScheduleRunId = (): string => `srun-${randomUUID().slice(0, 8)}`;

export class ScheduleStore {
  private list: Schedule[];
  private readonly listeners = new Set<() => void>();
  private chain: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string | null, schedules: Schedule[]) {
    this.list = schedules;
  }

  /** The schedules in `file`, or an empty set kept in memory only (file null: the demo, tests). */
  static async load(file: string | null): Promise<ScheduleStore> {
    if (file === null) return new ScheduleStore(null, []);
    const raw = await loadJson<{ version: 1; schedules: unknown[] }>(file, { version: 1, schedules: [] }, isFile);
    const kept = raw.schedules.filter((s): s is Schedule => {
      if (isSchedule(s)) return true;
      log('schedules.json: dropped a damaged schedule');
      return false;
    });
    return new ScheduleStore(file, kept);
  }

  /** An in-memory store holding these (tests). */
  static of(schedules: Schedule[], file: string | null = null): ScheduleStore { return new ScheduleStore(file, schedules); }

  all(): readonly Schedule[] { return this.list; }
  get(id: string): Schedule | undefined { return this.list.find((s) => s.id === id); }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  add(schedule: Schedule): Schedule {
    this.list = [...this.list, schedule];
    this.changed();
    return schedule;
  }

  /** Changes some fields; an undefined value removes that field. Resolves once on disk. */
  patch(id: string, patch: Partial<Schedule>): Schedule | undefined {
    let found: Schedule | undefined;
    this.list = this.list.map((s) => {
      if (s.id !== id) return s;
      const next = { ...s, ...patch };
      for (const k of Object.keys(next) as (keyof Schedule)[]) if (next[k] === undefined) delete next[k];
      found = next;
      return next;
    });
    if (found) this.changed();
    return found;
  }

  /** A run's entry, newest first, at most HISTORY_KEEP kept. */
  record(id: string, run: ScheduleRun, patch: Partial<Schedule> = {}): Schedule | undefined {
    const s = this.get(id);
    if (!s) return undefined;
    return this.patch(id, { ...patch, history: [run, ...s.history.filter((r) => r.id !== run.id)].slice(0, HISTORY_KEEP) });
  }

  /** Changes one history entry in place. */
  updateRun(id: string, runId: string, change: Partial<ScheduleRun>, patch: Partial<Schedule> = {}): Schedule | undefined {
    const s = this.get(id);
    if (!s) return undefined;
    return this.patch(id, { ...patch, history: s.history.map((r) => (r.id === runId ? { ...r, ...change } : r)) });
  }

  remove(id: string): boolean {
    const before = this.list.length;
    this.list = this.list.filter((s) => s.id !== id);
    if (this.list.length === before) return false;
    this.changed();
    return true;
  }

  /** Resolves when every save asked for so far is written. */
  flush(): Promise<void> { return this.chain; }

  private changed(): void {
    void this.save().catch((err: unknown) => log(`schedules.json not saved: ${(err as Error).message}`));
    for (const cb of [...this.listeners]) {
      try { cb(); } catch (err) { log(`schedule listener failed: ${(err as Error).message}`); }
    }
  }

  private save(): Promise<void> {
    if (this.file === null) return Promise.resolve();
    const file = this.file;
    this.chain = this.chain
      .catch(() => {})
      .then(() => saveJsonAtomic(file, { version: 1, schedules: this.list } satisfies SchedulesFile));
    return this.chain;
  }
}
