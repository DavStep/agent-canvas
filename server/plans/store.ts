import { isOperation } from '../../shared/operations.ts';
// ~/.agent-canvas/plans.json: each agent's current board plan (shared/plans.ts), one per chat that
// posted it, so a relaunch shows the same checklist. Plans not touched for PLAN_KEEP_MS are
// dropped when the file is read. Without a file (the demo) it lives in memory only.
import {
  MAX_PLAN_TITLE, MAX_STEP_TITLE, MAX_STEPS, SET_STATUSES,
  type BoardPlan, type PlanStep,
} from '../../shared/plans.ts';
import { createDebouncedSave, loadJson, saveJsonAtomic, type DebouncedSave } from '../persist.ts';

interface PlansFile { version: 1; plans: BoardPlan[] }

export const PLAN_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_PLANS = 200;
const SAVE_DEBOUNCE_MS = 300;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

type QueueLink = Pick<import('../../shared/runs.ts').QueuedRun, 'id' | 'after' | 'mode'>;
function isSource(v: unknown): boolean {
  if (!isRecord(v) || ![v.origin, v.worker, v.operation, v.turn].every(id => typeof id === 'string' && id)) return false;
  const q = v.queued;
  return q === undefined || isRecord(q) && typeof q.id === 'string' && isTime(q.completedAt) && typeof q.checked === 'boolean'
    && isRecord(q.outcome) && typeof q.outcome.declared === 'boolean' &&
    ['verified', 'unverified', 'blocked', 'planned', 'answer'].includes(String(q.outcome.kind));
}

function isStep(v: unknown): v is PlanStep {
  return isRecord(v) && typeof v.id === 'string' && v.id !== '' && typeof v.title === 'string' && v.title.length <= MAX_STEP_TITLE
    && (v.source === undefined || isSource(v.source))
    && (v.chat === undefined || (typeof v.chat === 'string' && v.chat !== ''))
    && (v.linkedAt === undefined || isTime(v.linkedAt))
    && (v.queue === undefined || (isRecord(v.queue) && typeof v.queue.id === 'string' && Array.isArray(v.queue.after)
      && v.queue.after.every(id => typeof id === 'string') && (v.queue.mode === 'all' || v.queue.mode === 'any')))
    && (v.set === undefined || (SET_STATUSES as readonly unknown[]).includes(v.set));
}

export function isPlan(v: unknown): v is BoardPlan {
  return isRecord(v) && typeof v.owner === 'string' && v.owner !== '' && typeof v.title === 'string' && v.title.length <= MAX_PLAN_TITLE
    && Array.isArray(v.steps) && v.steps.length <= MAX_STEPS && v.steps.every(isStep)
    && (v.operation === undefined || isOperation(v.operation))
    && isTime(v.createdAt) && isTime(v.updatedAt);
}

const isPlansFile = (v: unknown): v is PlansFile => isRecord(v) && v.version === 1 && Array.isArray(v.plans);

export class PlanStore {
  private readonly listeners = new Set<() => void>();
  private readonly saver: DebouncedSave;

  private constructor(private readonly file: string | null, private plans: BoardPlan[]) {
    this.saver = createDebouncedSave(async () => {
      if (this.file !== null) await saveJsonAtomic(this.file, { version: 1, plans: this.plans } satisfies PlansFile);
    }, SAVE_DEBOUNCE_MS);
  }

  /** `file` null: in memory only (the demo), seeded with `seed`. */
  static async load(file: string | null, now: number = Date.now(), seed: BoardPlan[] = []): Promise<PlanStore> {
    const raw = file === null ? { version: 1 as const, plans: seed } : await loadJson<PlansFile>(file, { version: 1, plans: [] }, isPlansFile);
    // A damaged plan is dropped, never the whole file.
    return new PlanStore(file, raw.plans.filter((p) => isPlan(p) && now - p.updatedAt < PLAN_KEEP_MS));
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  all(): readonly BoardPlan[] { return this.plans; }
  get(owner: string): BoardPlan | undefined { return this.plans.find((p) => p.owner === owner); }

  /** Puts `plan` in place of its owner's, newest first. */
  put(plan: BoardPlan): void {
    if (!isPlan(plan)) throw new Error('That plan is not valid.');
    this.plans = [plan, ...this.plans.filter((p) => p.owner !== plan.owner)].slice(0, MAX_PLANS);
    this.changed();
  }

  remove(owner: string): boolean {
    const before = this.plans.length;
    this.plans = this.plans.filter((p) => p.owner !== owner);
    if (this.plans.length === before) return false;
    this.changed();
    return true;
  }

  /** A queued chat (plan:<run>) started as `session`: steps linked to the one now name the other. */
  resolve(resolvePlan: (id: string) => string, queue: readonly QueueLink[] = []): void {
    const byId = new Map(queue.map(run => [run.id, run]));
    let changed = false;
    this.plans = this.plans.map(plan => {
      const steps = plan.steps.map(step => {
        if (!step.chat) return step;
        const runId = step.chat.startsWith('plan:') ? step.chat.slice(5) : step.queue?.id;
        const run = runId && byId.get(runId);
        const chat = resolvePlan(step.chat);
        const same = !run || (step.queue?.id === run.id && step.queue.mode === run.mode
          && step.queue.after.length === run.after.length && run.after.every((v, i) => v === step.queue!.after[i]));
        if (chat === step.chat && same) return step;
        changed = true;
        return { ...step, chat, ...(run ? { queue: { id: run.id, after: [...run.after], mode: run.mode } } : {}) };
      });
      return steps.every((s, i) => s === plan.steps[i]) ? plan : { ...plan, steps };
    });
    if (changed) this.changed();
  }

  flush(): Promise<void> { return this.saver.flush(); }

  private changed(): void {
    this.saver.schedule();
    for (const cb of this.listeners) cb();
  }
}

/** Steps linked to a queued chat (plan:<run>) follow the chat it started as for good: written into
    the plan when the run starts, and once now for runs that started while the app was closed, so a
    step still reads after its run leaves the queue and the queue's receipt for it expires. */
export function followStartedRuns(plans: PlanStore, runs: { runs?(): readonly QueueLink[]; resolvePlan(id: string): string; onChange(cb: () => void): () => void }): () => void {
  const follow = () => plans.resolve((id) => runs.resolvePlan(id), runs.runs?.());
  follow();
  return runs.onChange(follow);
}
