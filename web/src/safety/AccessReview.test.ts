// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { AccessRequest } from '../../../shared/accessRequest.ts';
import type { CanvasBridge } from '../../../shared/bridge.ts';
import { accessGesture } from '../../../electron/accessGesture.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('renders only main’s review for the current conversation and forwards a decision without any target data', async () => {
  let push!: (view: AccessRequest) => void;
  const off = vi.fn();
  const decideAccess = vi.fn(async () => {});
  const gesture = accessGesture();
  (window as { canvas?: Partial<CanvasBridge> }).canvas = {
    onAccessRequest: (_, cb) => { push = cb; return off; }, decideAccess,
  };
  const { AccessReview } = await import('./AccessReview.tsx');
  const pending = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const view: AccessRequest = { origin: 'one', id: 'review', folder: '/project', status: 'pending', rows: [
    { id: 'a', provider: 'codex', cwd: '/project', title: 'Review', current: 'Auto', busy: true, status: 'ready' },
    { id: 'b', provider: 'acp', cwd: '/linked', title: 'Review', current: 'Strict', busy: false, status: 'unsupported', detail: 'Missing preset.' },
  ] };
  try {
    await act(async () => root.render(createElement(AccessReview, { origin: 'one', onPending: pending })));
    act(() => push({ ...view, origin: 'other' }));
    expect(document.querySelector('button')).toBeNull();
    act(() => push(view));
    expect(pending).toHaveBeenLastCalledWith('one');
    expect(document.body.textContent).toContain('Auto → Full access');
    expect(document.body.textContent).toContain('Missing preset.');
    expect(document.body.textContent).toContain('/linked');
    const button = document.querySelector<HTMLButtonElement>('[data-access-decision="approve"]')!;
    expect(button.textContent).toMatch(/1 chat$/);
    act(() => button.click());
    // A synthetic click can reach the page handler but can never pass the isolated preload.
    expect(gesture('one', 'review', 'approve')).toBe(false);
    expect(decideAccess).toHaveBeenCalledExactlyOnceWith('one', 'review', 'approve');
    expect(button.disabled).toBe(true);
    act(() => push({ ...view, status: 'cancelled' }));
    expect(pending).toHaveBeenLastCalledWith(null);
    expect(document.body.textContent).toContain('Cancelled');
    expect(document.querySelector('[data-access-decision]')).toBeNull();
    act(() => push({ ...view, id: 'fresh' }));
    act(() => document.querySelector<HTMLButtonElement>('[data-access-decision="cancel"]')!.click());
    expect(decideAccess).toHaveBeenLastCalledWith('one', 'fresh', 'cancel');
  } finally {
    act(() => root.unmount());
    expect(off).toHaveBeenCalledOnce();
    delete window.canvas;
  }
});
