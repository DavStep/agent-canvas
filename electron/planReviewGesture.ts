import type { ReviewRequest } from '../shared/planReview.ts';

/** The isolated preload accepts one invocation during this exact trusted click.
 * Keyboard activation of a native button produces the same click. */
export function planReviewGesture() {
  let pending: string | undefined;
  window.addEventListener('click', event => {
    pending = undefined;
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    pending = event.target.closest<HTMLButtonElement>('button[data-plan-review]:enabled')?.dataset.planReview;
    if (pending) setTimeout(() => { pending = undefined; }, 0);
  }, true);
  return (request: ReviewRequest) => {
    const click = pending;
    pending = undefined;
    return !!click && click === JSON.stringify(request);
  };
}
