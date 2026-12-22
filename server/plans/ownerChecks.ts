import type { OwnerCheck, ReviewAction, ReviewRequest } from '../../shared/planReview.ts';
import { planView, type BoardPlan, type PlanContext } from '../../shared/plans.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';

const valid = (v: unknown): v is OwnerCheck[] => Array.isArray(v) && v.every(r => r &&
  typeof r.owner === 'string' && typeof r.step === 'string' && typeof r.result === 'string' && Number.isFinite(r.at));

// Only the owner IPC has a writer. Plans, worker receipts and automation
// remain independent of the acknowledgement, including after a relaunch.
export class OwnerChecks {
  private pending = Promise.resolve();
  private constructor(private file: string | null, private rows: OwnerCheck[]) {}

  static async load(file: string | null) {
    return new OwnerChecks(file, file ? await loadJson(file, [], valid) : []);
  }

  attach(plans: readonly BoardPlan[]): BoardPlan[] {
    const byOwner = new Map<string, OwnerCheck[]>();
    for (const r of this.rows) {
      const group = byOwner.get(r.owner) ?? [];
      group.push(r);
      byOwner.set(r.owner, group);
    }
    return plans.map(p => byOwner.has(p.owner) || p.ownerChecks ? { ...p, ownerChecks: byOwner.get(p.owner) } : p);
  }

  change(request: ReviewRequest, context: () => PlanContext, busy: (review: ReviewAction) => boolean) {
    const validate = () => {
      const ctx = context();
      const plan = ctx.plans?.find(p => p.owner === request.owner);
      const current = plan && planView(plan, ctx).steps.find(s => s.id === request.step)?.review;
      if (!current || current.result !== request.result || current.undo !== request.undo || busy(current)) {
        throw new Error('This result changed. Review the latest reply.');
      }
      return { plans: ctx.plans!, anchor: current.anchor };
    };
    const write = async (rows: OwnerCheck[]) => {
      if (this.file) await saveJsonAtomic(this.file, rows);
    };
    const change = this.pending.then(async () => {
      const { plans, anchor } = validate();
      const next = this.rows.filter(r => (r.owner !== request.owner || r.step !== request.step) && plans.some(p => p.owner === r.owner));
      const { owner, step, result } = request;
      if (!request.undo) next.push({ owner, step, result, anchor, at: Date.now() });
      await write(next);
      try { validate(); } catch (error) {
        await write(this.rows);
        throw error;
      }
      this.rows = next;
    });
    this.pending = change.catch(() => {});
    return change;
  }
}
