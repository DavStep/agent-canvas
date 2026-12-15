import type { AccessDecision } from '../shared/accessRequest.ts';

/** Bind the isolated preload's one-use gesture to this exact button and review. */
export function accessGesture() {
  let pending: { origin: string; request: string; decision: string } | undefined;
  window.addEventListener('click', event => {
    pending = undefined;
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('button[data-access-decision]');
    if (!button || button.disabled) return;
    const { accessOrigin: origin, accessRequest: request, accessDecision: decision } = button.dataset;
    if (!origin || !request || !decision) return;
    const click = pending = { origin, request, decision };
    setTimeout(() => { if (pending === click) pending = undefined; }, 0);
  }, true);
  return (origin: string, request: string, decision: AccessDecision) => {
    const click = pending;
    pending = undefined;
    return !!click && click.origin === origin && click.request === request && click.decision === decision;
  };
}
