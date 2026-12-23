import { useState } from 'react';
import type { ReviewAction, ReviewRequest } from '../../../shared/planReview.ts';

export function ReviewButton({ action, title }: { action: ReviewAction; title: string }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { owner, step, result, undo } = action;
  const request: ReviewRequest = { owner, step, result, undo };
  const label = undo ? 'Undo' : 'Mark as checked';
  const save = async () => {
    // Keep the button focused while saving. Native disabled drops keyboard focus.
    if (saving) return;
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
  return <>
    <div className="plan-review">
      {undo && <span className="plan-step-word">{saving ? 'Saving…' : 'Checked'}</span>}
      <button type="button" className={undo ? 'plan-undo' : 'plan-accept'}
        data-plan-review={JSON.stringify(request)} aria-disabled={saving} aria-busy={saving}
        aria-label={label + ' — ' + title} onClick={save}
        title={undo ? 'Checked by you · Undo' : 'Accept this result after your review. Automated checks stay unchanged.'}>
        {undo ? (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 2.5 2.5 6 6 9.5M3 6h6.5a3.5 3.5 0 0 1 0 7H7" />
          </svg>
        ) : saving ? 'Saving…' : label}
      </button>
    </div>
    {error && <span className="plan-review-error" role="alert">{error}</span>}
  </>;
}
