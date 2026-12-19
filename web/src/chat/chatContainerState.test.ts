// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { EMPTY_COUNTS } from '../../../shared/artifacts.ts';
import { ArtifactsPanel } from '../artifacts/ArtifactsPanel.tsx';
import { ResizeHandle } from './ResizeHandle.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('marks only the containing desk while its viewer is present and still focuses the active tab', async () => {
  const desk = document.createElement('section');
  desk.className = 'desk';
  document.body.append(desk);
  const root = createRoot(desk);
  const close = vi.fn();
  try {
    await act(async () => root.render(createElement(StrictMode, null, createElement(ArtifactsPanel, {
      sessionId: 's', data: null, counts: { ...EMPTY_COUNTS, plan: true }, tab: 'plan', onTab: vi.fn(), onClose: close,
    }))));
    expect(desk.hasAttribute('data-artifacts-open')).toBe(true);
    expect(document.activeElement).toBe(desk.querySelector('[role="tab"]'));
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(close).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    expect(desk.hasAttribute('data-artifacts-open')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    desk.remove();
  }
});

it.each(['rail', 'preview'] as const)('clears %s resize state on cancel and unmount', async panel => {
  const screen = document.createElement('div');
  screen.className = 'chat-screen is-full';
  const root = createRoot(screen);
  const resize = vi.fn();
  await act(async () => root.render(createElement(ResizeHandle, { panel, width: 330, onResize: resize })));
  const handle = screen.querySelector<HTMLElement>('[role="separator"]')!;
  handle.setPointerCapture = vi.fn();
  handle.hasPointerCapture = () => false;
  const pointer = (type: string) => act(async () => {
    handle.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: type === 'pointermove' ? 10 : 0 }));
  });
  const attr = 'data-resizing-' + panel;
  await pointer('pointerdown');
  expect(screen.hasAttribute(attr)).toBe(true);
  await pointer('pointermove');
  expect(resize).toHaveBeenCalledWith(panel, panel === 'rail' ? 340 : 320);
  await pointer('pointercancel');
  expect(screen.hasAttribute(attr)).toBe(false);
  await pointer('pointerdown');
  await act(async () => root.unmount());
  expect(screen.hasAttribute(attr)).toBe(false);
});
