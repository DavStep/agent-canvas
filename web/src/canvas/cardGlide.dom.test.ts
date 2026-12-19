// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createCardGlide } from './cardGlide.ts';

afterEach(() => { vi.unstubAllGlobals(); });

it('reads all new slots before any glide can invalidate the next card’s layout', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const board = document.createElement('div');
  board.innerHTML = '<section class="zone" data-zone-id="z"><div class="card" data-card-id="a"></div><div class="card" data-card-id="b"></div></section>';
  const zones = new Map([['z', { x: 0, y: 0 }]]);
  const glide = createCardGlide();
  const calls: string[] = [];
  let offset = 0;
  for (const card of board.querySelectorAll<HTMLElement>('.card')) {
    Object.defineProperty(card, 'offsetLeft', { get() { calls.push('read ' + card.dataset.cardId); return offset; } });
    Object.defineProperty(card, 'animate', { value(frames: Keyframe[]) {
      calls.push('move ' + card.dataset.cardId + ' ' + frames[0]!.translate);
    } });
  }
  glide.run(board, zones, null);
  calls.length = 0;
  offset = 84;
  glide.run(board, zones, null);
  expect(calls).toEqual(['read a', 'read b', 'move a -84px 0px', 'move b -84px 0px']);
});
