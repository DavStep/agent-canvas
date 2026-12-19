// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { PanZoom } from '../canvas/usePanZoom.ts';
import { moveBoardItem } from './moveBoardItem.ts';

it.each(['pointerup', 'pointercancel', 'blur', 'Escape'])('shows note targets only from pickup until %s', end => {
  const workspace = document.createElement('main');
  workspace.innerHTML = '<div class="board"><div class="board-note"></div></div><div data-note-target="chat"></div>';
  document.body.append(workspace);
  const note = workspace.querySelector<HTMLElement>('.board-note')!;
  const target = workspace.querySelector<HTMLElement>('[data-note-target]')!;
  note.getAnimations = () => [];
  const view = { transform: { x: 0, y: 0, k: 1 }, hold() {}, watch: () => () => {} } as unknown as PanZoom;
  const handoff = vi.fn();
  const pointer = (type: string, clientX: number) => new PointerEvent(type, { pointerId: 1, clientX });
  const marked = () => document.body.hasAttribute('data-note-drag');
  try {
    moveBoardItem(pointer('pointerdown', 0), note, note, workspace, view, {
      id: 'note', home: null, width: 200, height: 100, createGhost: () => document.createElement('div'),
      handoffAt: () => target, onComposer: handoff, onPlace: vi.fn(),
    });
    window.dispatchEvent(pointer('pointermove', 1));
    expect(marked()).toBe(false);
    window.dispatchEvent(pointer('pointermove', 15));
    expect(marked()).toBe(true);
    window.dispatchEvent(end === 'Escape' ? new KeyboardEvent('keydown', { key: end }) : pointer(end, 15));
    expect(marked()).toBe(false);
    expect(target.classList.contains('is-board-drop')).toBe(false);
    if (end === 'pointerup') expect(handoff).toHaveBeenCalledWith(target);
    else expect(handoff).not.toHaveBeenCalled();
  } finally {
    window.dispatchEvent(pointer('pointercancel', 15));
    workspace.remove();
  }
});
