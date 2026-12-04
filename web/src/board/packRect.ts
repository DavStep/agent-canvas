// Find the first free rectangle in reading order, using board pixels. A leftmost fit
// starts at the rim or the end of an obstacle's horizontal gap. At each such x, a
// top-to-bottom scan finds the first vertical gap tall enough for the whole item.
import { COLUMN_GAP } from '../../../shared/cardSlots.ts';
import { CARD_GAP } from '../canvas/stackCards.ts';
import type { Box } from './zoneGeometry.ts';

export function packRect(occupied: Iterable<Box>, width: number, height: number, available: number, start: number) {
  const obstacles = [...occupied].sort((a, b) => a.top - b.top);
  const edges = new Set([0]);
  for (const box of obstacles) {
    const edge = box.left + box.width + COLUMN_GAP;
    if (edge + width <= available) edges.add(edge);
  }
  let best = { left: 0, top: Infinity };
  for (const left of [...edges].sort((a, b) => a - b)) {
    let top = start;
    for (const box of obstacles) {
      if (top + height + CARD_GAP <= box.top) break;
      if (left >= box.left + box.width + COLUMN_GAP || left + width + COLUMN_GAP <= box.left) continue;
      top = Math.max(top, box.top + box.height + CARD_GAP);
    }
    if (top < best.top) best = { left, top };
    if (top === start) break;
  }
  return best;
}
