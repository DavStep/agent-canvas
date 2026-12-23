import type { ChatItem } from '../../../shared/chat.ts';
import { matchesReview } from '../../../shared/planReview.ts';
import type { StepView } from '../../../shared/plans.ts';
import { PlanStepRow } from './PlanChecklist.tsx';

/** Only show the action under the answer that the plan actually follows. */
export function WorkerReviews({ steps, items }: { steps: StepView[]; items: ChatItem[] }) {
  const rows = steps.flatMap(step => step.review && matchesReview(step.review, items)
    ? [<PlanStepRow key={step.review.result} step={step} compact={false} />] : []);
  return rows.length ? <div className="worker-review plan-list is-chat">
    <ol aria-label="Review results">{rows}</ol>
  </div> : null;
}
