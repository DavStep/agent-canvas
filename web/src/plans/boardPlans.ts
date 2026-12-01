// Which plans the board shows, read (shared/plans.ts): every plan still under way, and a finished
// one for a while after its last change, so the owner sees it end and the card then quiets down.
import { planView, planViews, type PlanContext, type PlanView } from '../../../shared/plans.ts';

/** A finished plan stays on its card this long after it last changed. */
export const SETTLED_PLAN_MS = 12 * 60 * 60 * 1000;
/** `now` is read in steps of this, so a ticking clock does not redraw the zones. */
export const PLAN_CLOCK_MS = 10 * 60 * 1000;

const settled = (v: PlanView): boolean => v.status === 'done' || v.status === 'skipped';

export function boardPlanViews(ctx: PlanContext, now: number): Map<string, PlanView> {
  const out = new Map<string, PlanView>();
  if (!ctx.plans?.length) return out;
  for (const [owner, view] of planViews(ctx)) {
    if (!settled(view) || now - view.updatedAt < SETTLED_PLAN_MS) out.set(owner, view);
  }
  return out;
}

/** The plan a chat posted, read, for the foot of that chat; undefined when it has none. */
export function chatPlan(snap: { sessions: PlanContext['sessions']; runs?: PlanContext['runs']; plans?: PlanContext['plans'] } | null, id: string | null): PlanView | undefined {
  const plan = id === null ? undefined : snap?.plans?.find((p) => p.owner === id);
  return plan && snap ? planView(plan, snap) : undefined;
}
