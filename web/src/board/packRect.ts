// Find the first free rectangle in reading order, using board pixels. A leftmost fit
// starts at the rim or the end of an obstacle's horizontal gap. At each such x, a
// top-to-bottom scan finds the first vertical gap tall enough for the whole item.
import { COLUMN_GAP } from '../../../shared/cardSlots.ts';
import { CARD_GAP } from '../canvas/stackCards.ts';
import type { Box } from './zoneGeometry.ts';

// A parked item just beyond the right or bottom edge must not push the
// existing row away. Leave the usual gap when finding a new slot past it.
function clears(o: Box, left: number, top: number, width: number, height: number) {
  return left >= o.left + o.width + COLUMN_GAP || o.left >= left + width + (o.outside ? 0 : COLUMN_GAP)
    || top >= o.top + o.height + CARD_GAP || o.top >= top + height + (o.outside ? 0 : CARD_GAP);
}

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
      if (clears(box, left, top, width, height)) continue;
      top = Math.max(top, box.top + box.height + CARD_GAP);
    }
    if (top < best.top) best = { left, top };
    if (top === start) break;
  }
  return best;
}

/** The row being filled: its top, the first free x along it, and its tallest card's bottom.
    `under`: boxes a new row starts below rather than beside (the orchestrator). */
export interface ReadingRow { top: number; left: number; bottom: number; under?: readonly Box[] }

/** The next place in reading order: further along the current row, else the start of the row
    below its tallest card, so the board reads left to right, top row to bottom row. A card never
    goes back into a gap above or before the one placed last. Moves `row` past the place. */
export function readingSlot(occupied: Iterable<Box>, width: number, height: number, available: number, row: ReadingRow) {
  const obstacles = [...occupied];
  const fits = (left: number, top: number) => obstacles.every(o => clears(o, left, top, width, height));
  for (;;) {
    const edges = new Set([row.left]);
    for (const o of obstacles) {
      const edge = o.left + o.width + COLUMN_GAP;
      if (edge > row.left) edges.add(edge);
    }
    // The row's first place may overflow a zone narrower than the card; later ones may not.
    const lefts = [...edges].filter(x => x === 0 || x + width <= available).sort((a, b) => a - b);
    const left = lefts.find(x => fits(x, row.top));
    if (left !== undefined) {
      const at = { left, top: row.top };
      row.left = left + width + COLUMN_GAP;
      row.bottom = Math.max(row.bottom, row.top + height);
      return at;
    }
    // Nothing fits along this row: start the next one below its tallest card or, while the
    // row is still empty, below the obstacle at x = 0 that frees space soonest. A row goes
    // below the orchestrator at the left edge; beside anything else there (a preview, a
    // diagram) it starts at the first free x, so the space right of a tall tile fills.
    let next = row.left > 0 ? row.bottom + CARD_GAP
      : Math.min(...obstacles.map(o => o.top + o.height + CARD_GAP).filter(y => y > row.top));
    const under = row.under ?? [];
    for (let o; (o = under.find(o => !clears(o, 0, next, width, height)));) next = o.top + o.height + CARD_GAP;
    Object.assign(row, { top: next, left: 0, bottom: next });
  }
}
