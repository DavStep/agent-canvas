import { useState } from 'react';
import type { ReviewAction, ReviewRequest } from '../../../shared/planReview.ts';
import type { ChatItem } from '../../../shared/chat.ts';
import { matchesReview } from '../../../shared/planReview.ts';
import type { StepView } from '../../../shared/plans.ts';

export function ReviewButton({ action, title }: { action: ReviewAction; title: string }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { owner, step, result, undo } = action;
  const request: ReviewRequest = { owner, step, result, undo };
  const label = undo ? 'Undo' : 'Mark as checked';
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await window.canvas!.reviewPlanStep(request);
    } catch {
      setError('Could not save. Check the latest result and try again.');
    } finally {
      setSaving(false);
    }
  };
  return <div className="plan-review">
    <button type="button" data-plan-review={JSON.stringify(request)} disabled={saving}
      aria-label={label + ' — ' + title} onClick={save}
      title={undo ? 'Undo your review' : 'Accept this result after your review. Automated checks stay unchanged.'}>
      {saving ? 'Saving…' : label}
    </button>
    {error && <span role="alert">{error}</span>}
  </div>;
}

/** Only show the action under the answer that the plan actually follows. */
export function WorkerReviews({ steps, items }: { steps: StepView[]; items: ChatItem[] }) {
  return steps.map(step => {
    const action = step.review;
    if (!action || !matchesReview(action, items)) return null;
    return <div key={action.result} className="worker-review">
      <div><span>{step.word}</span><p>{step.title}</p></div>
      <ReviewButton action={action} title={step.title} />
    </div>;
  });
}
