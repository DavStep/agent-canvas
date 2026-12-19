import type { ItemPlace } from '../../../shared/boardItems.ts';
import { holdItem } from '../canvas/dragItem.ts';
import { readSnap, snapToGrid } from '../canvas/snap.ts';
import type { PanZoom } from '../canvas/usePanZoom.ts';
import { dragZoneAt, gridBounds, gridPlace } from './geometry.ts';
import { dropFrom, itemLive } from './itemLive.ts';

interface MoveOptions {
  id: string;
  home: string | null;
  screenTranslation?: boolean;
  width: number;
  height: number;
  createGhost(): HTMLElement;
  handoffAt?(x: number, y: number): HTMLElement | null;
  onComposer?(target: HTMLElement): void;
  onPlace(place: ItemPlace): void;
}

export function moveBoardItem(down: PointerEvent, capture: Element, el: HTMLElement, ws: HTMLElement, view: PanZoom, o: MoveOptions): void {
  const board = ws.querySelector<HTMLElement>('.board');
  if (!board) return;
  const grid = gridBounds(board);
  const targetAt = dragZoneAt(board, view.transform.k);
  const tile = el.closest<HTMLElement>('.board-item-tile');
  const rest = tile ? { left: Number(tile.dataset.left), top: Number(tile.dataset.top) } : undefined;
  let zone = o.home;
  let ghost: HTMLElement | undefined;
  let composer: HTMLElement | null = null;
  let inside = true;

  function end() {
    ws.classList.remove('is-item-dragging');
    if (o.handoffAt && !document.querySelector('.board-note.is-lifted')) document.body.removeAttribute('data-note-drag');
    composer?.classList.remove('is-board-drop');
    ghost?.remove();
    el.style.visibility = '';
    if (itemLive.get()?.id === o.id) itemLive.set(null);
  }
  holdItem(down, capture, el, {
    board, view, screenTranslation: o.screenTranslation,
    canPanAt: o.handoffAt && (event => !o.handoffAt!(event.clientX, event.clientY)),
    onLift: () => {
      ws.classList.add('is-item-dragging');
      // A body :has() watching for lifted notes restyles the board and chat on every keystroke.
      if (o.handoffAt) document.body.setAttribute('data-note-drag', '');
    },
    onFrame: ({ event, grip, zoom }) => {
      const { clientX: x, clientY: y } = event;
      const bounds = ws.getBoundingClientRect();
      inside = x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
      const handoff = o.handoffAt?.(x, y);
      const zoneEl = inside && !handoff ? targetAt(x, y, zoom) : null;
      zone = zoneEl?.dataset.zoneId ?? null;
      const cards = zoneEl?.querySelector(':scope > .cards')?.getBoundingClientRect();
      const next = handoff ?? (!inside && o.onComposer ? document.elementFromPoint(x, y)?.closest<HTMLElement>('.composer') ?? null : null);
      if (composer !== next) {
        composer?.classList.remove('is-board-drop');
        composer = next;
        composer?.classList.add('is-board-drop');
      }
      const showGhost = !inside || !!handoff;
      if (showGhost && !ghost) {
        ghost = o.createGhost();
        ghost.classList.add('board-item-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        document.body.append(ghost);
      }
      if (ghost) {
        ghost.hidden = !showGhost;
        if (showGhost) ghost.style.translate = `${x + 12}px ${y + 12}px`;
        el.style.visibility = showGhost ? 'hidden' : '';
      }
      if (!handoff && (zone !== null || o.home !== null)) {
        itemLive.set({ id: o.id, home: o.home, rest, over: zone && cards
          ? { place: gridPlace(zone, (x - cards.left) / zoom - grip.x, (y - cards.top) / zoom - grip.y, grid), width: o.width, height: o.height }
          : null });
      } else if (itemLive.get()?.id === o.id) itemLive.set(null);
    },
    onDrop: ({ at }) => {
      const over = itemLive.get()?.over;
      const from = el.getBoundingClientRect();
      end();
      if (composer || !inside) {
        el.style.translate = '';
        if (composer) o.onComposer?.(composer);
        return;
      }
      const round = readSnap() ? snapToGrid : Math.round;
      const place = over ? over.place
        : { zone: null, x: round(at.x), y: round(at.y) };
      dropFrom.set(o.id, from);
      o.onPlace(place);
      // A no-op drop may never cause a React commit.
      requestAnimationFrame(() => {
        if (dropFrom.get(o.id) === from) { dropFrom.delete(o.id); el.style.translate = ''; }
      });
    },
    onCancel: end,
  });
}
