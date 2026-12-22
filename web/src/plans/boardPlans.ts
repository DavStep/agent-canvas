// Which plans the board shows, read (shared/plans.ts): every plan still under way, and a finished
// one until it has had its time on the card (PLAN_HIDE_MS). The card itself folds and drops a
// finished plan sooner, once the owner has seen it (settle.ts); this only stops reading old ones.
import { PLAN_HIDE_MS, planView, planViews, type PlanContext, type PlanView } from '../../../shared/plans.ts';
/** `now` is read in steps of this, so a ticking clock does not redraw the zones. */
export const PLAN_CLOCK_MS = 10 * 60 * 1000;

export function boardPlanViews(ctx: PlanContext, now: number): Map<string, PlanView> {
  const out = new Map<string, PlanView>();
  if (!ctx.plans?.length) return out;
  for (const [owner, view] of planViews(ctx)) {
    // The clock is read in PLAN_CLOCK_MS steps: keep one more step, so the card's own timer decides.
    if (view.settledAt === undefined || now - view.settledAt < PLAN_HIDE_MS + PLAN_CLOCK_MS) out.set(owner, view);
  }
  return out;
}

/** The plan a chat posted, read, for the foot of that chat; undefined when it has none. */
export function chatPlan(snap: Pick<PlanContext, 'sessions' | 'runs' | 'plans' | 'appVersion' | 'workerAssignments'> | null, id: string | null): PlanView | undefined {
  const plan = id === null ? undefined : snap?.plans?.find((p) => p.owner === id);
  return plan && snap ? planView(plan, snap) : undefined;
}

/** The explicit plan link, or the task that created this chat. */
export function approvalTask(ctx: PlanContext, id: string) {
  const run = ctx.runs?.findLast(r => r.startedId === id && !r.message);
  for (const plan of ctx.plans ?? []) {
    const step = plan.steps.find(s => s.chat === id || (run && s.chat === 'plan:' + run.id));
    if (step) return {id: plan.owner, title: step.title};
  }
  if (run) {
    const title = run.target.kind === 'new' && run.target.title || run.prompt.split('\n').find(s => s.trim() && !s.startsWith('<!--'));
    if (title) return {id, title};
  }
  return undefined;
}

/** Index only currently actionable results, never a past assignment on a reused card. */
export function reviewSteps(ctx: PlanContext | null) {
  const byWorker = new Map<string, PlanView['steps']>();
  if (!ctx) return byWorker;
  for (const plan of ctx.plans ?? []) {
    for (const step of planView(plan, ctx).steps) {
      if (!step.review) continue;
      const id = step.review.worker;
      const steps = byWorker.get(id) ?? [];
      steps.push(step);
      byWorker.set(id, steps);
    }
  }
  return byWorker;
}

export function reviewedSessions(sessions: PlanContext['sessions'], reviews: ReturnType<typeof reviewSteps>) {
  return sessions.map(s => reviews.get(s.id)?.every(step => step.checkedAt !== undefined)
    ? { ...s, ownerChecked: true as const } : s);
}
