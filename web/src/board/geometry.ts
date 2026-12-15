// Where things are on the board, read from the DOM: the zone under a screen point, a screen point
// in board coordinates, and the board rectangles of images (for Fit and for search's jump).
import { zonePlace } from '../../../shared/boardItems.ts';
import type { DOMRectLike } from '../canvas/usePanZoom.ts';

/** The zone under a screen point; `keep` stays chosen while the point is still on it, so a zone
    growing or shrinking under the hand does not flicker (as the board preview's drag does). */
export function zoneUnder(root: ParentNode, x: number, y: number, keep: string | null): HTMLElement | null {
  const els = [...root.querySelectorAll<HTMLElement>('.zone[data-zone-id]')];
  const inside = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; };
  const bare = els.find(el => el.classList.contains('is-bare'));
  const workspace = bare?.closest<HTMLElement>('.workspace');
  if (bare && workspace) return inside(workspace) ? bare : null;
  const kept = keep === null ? undefined : els.find((el) => el.dataset.zoneId === keep);
  return kept && inside(kept) ? kept : els.reverse().find(inside) ?? null;
}

/** A screen point on the board (canvas px); the board's origin is canvas (0, 0). */
export function toBoard(board: HTMLElement, x: number, y: number, k: number): { x: number; y: number } {
  const o = board.getBoundingClientRect();
  return { x: (x - o.left) / k, y: (y - o.top) / k };
}

const rectOf = (board: HTMLElement, el: HTMLElement, k: number): DOMRectLike => {
  const o = board.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return { x: (r.left - o.left) / k, y: (r.top - o.top) / k, width: r.width / k, height: r.height / k };
};

/** An image's rectangle on the board, or null when it is not drawn. */
export function itemRect(board: HTMLElement, id: string, k: number): DOMRectLike | null {
  const el = board.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`);
  return el ? rectOf(board, el, k) : null;
}

/** The rectangles of the images free on the board (those in zones are inside their zone's). */
export const freeItemRects = (board: HTMLElement, k: number): DOMRectLike[] =>
  [...board.querySelectorAll<HTMLElement>('.board-item-free > [data-item-id], :scope > [data-free-run-preview]')].map((el) => rectOf(board, el, k));

/** The camera frames outside placements too, without shifting the origin used for drops and search. */
export function focusedBounds(zone: HTMLElement, rect: DOMRectLike): DOMRectLike {
  const grid = zone.querySelector<HTMLElement>(':scope > .cards[data-fit-left]');
  if (!grid) return rect;
  const x = Math.min(0, grid.offsetLeft + Number(grid.dataset.fitLeft));
  const y = Math.min(0, grid.offsetTop + Number(grid.dataset.fitTop));
  const right = Math.max(rect.width, grid.offsetLeft + Number(grid.dataset.fitRight));
  const bottom = Math.max(rect.height, grid.offsetTop + Number(grid.dataset.fitBottom));
  return { x: rect.x + x, y: rect.y + y, width: right - x, height: bottom - y };
}

/** Layout coordinates ignore any in-flight card glide. Folded cards can have extra ancestors. */
export function zoneOffset(el: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = el; node && !node.classList.contains('zone'); node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

/** While a tile makes room, its growing zone must not swallow the next zone or follow the
    pointer onto empty canvas. Snapshot the clickable rims once, in board coordinates, so
    panning and zooming can continue under a stationary hand. */
export function dragZoneAt(board: HTMLElement, zoom: number, selector = '.zone[data-zone-id]') {
  const zones = [...board.querySelectorAll<HTMLElement>(selector)].reverse()
    .map(el => ({ el, rect: rectOf(board, el, zoom) }));
  const bare = zones.find(({ el }) => el.classList.contains('is-bare'))?.el;
  const workspace = bare?.closest('.workspace')?.getBoundingClientRect();
  return (x: number, y: number, k: number) => {
    if (bare && workspace) return x >= workspace.left && x < workspace.right && y >= workspace.top && y < workspace.bottom ? bare : null;
    const p = toBoard(board, x, y, k);
    return zones.find(({ rect: r }) => p.x >= r.x && p.x < r.x + r.width &&
      p.y >= r.y && p.y < r.y + r.height)?.el ?? null;
  };
}

/** Freeze the sortable area at pickup. The live slot can change the grid underneath it. */
export function gridBounds(board: HTMLElement) {
  const cards = board.querySelector<HTMLElement>('.zone.is-bare > .cards');
  return cards && { width: cards.offsetWidth, height: cards.offsetHeight };
}

export function gridPlace(zone: string, x: number, y: number, bounds: ReturnType<typeof gridBounds>) {
  const outside = !!bounds && (Math.round(x) < 0 || Math.round(y) < 0 ||
    Math.round(x) >= bounds.width || Math.round(y) >= bounds.height);
  return zonePlace(zone, x, y, outside);
}

export function resizeAnchor(el: HTMLElement) {
  const tile = el.closest<HTMLElement>('.board-item-tile, .board-tile');
  const zone = tile?.closest<HTMLElement>('.zone');
  if (!tile || !zone?.dataset.zoneId) return;
  const outside = tile.hasAttribute('data-outside');
  // The compact overview has a projected position. Resize there without replacing the saved one.
  if (outside && !zone.classList.contains('is-bare')) return;
  return { ...zonePlace(zone.dataset.zoneId, Number(tile.dataset.left), Number(tile.dataset.top), outside), resizedAt: Date.now() };
}
