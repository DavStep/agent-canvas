import type { PointerEvent, ReactNode } from 'react';
import type { ZonePlace } from '../../../shared/boardItems.ts';
import type { ItemTile } from './flowItems.ts';
import { dropFrom, type ItemLive } from './itemLive.ts';
import type { Box } from './zoneGeometry.ts';
import { COLUMN_STEP } from '../../../shared/cardSlots.ts';

export interface ZoneItem extends ItemTile { node: ReactNode; onPlace?(place: ZonePlace): void }

export function itemTilesFor(items: readonly ZoneItem[], hand: ItemLive | null, zone: string): ItemTile[] {
  const tiles: ItemTile[] = [];
  for (const it of items) {
    if (hand?.id === it.id && hand.over !== undefined) continue;
    const { id, col, left, top, outside, resizedAt, width, height, beside, automatic } = it;
    tiles.push({ id, col, left, top, outside, resizedAt, width, height, beside, automatic, ...(hand?.id === id ? { ...hand.anchor, ...hand.size } : undefined) });
  }
  const over = hand?.over;
  if (over?.place.zone === zone && hand) {
    tiles.push({ id: hand.id, ...over.place, width: over.width, height: over.height });
    if (hand.home !== zone && hand.attached) tiles.push(...hand.attached);
  }
  return tiles;
}

export function DropSlot({ box, item }: { box: Box; item?: boolean }) {
  return <i className={`board-tile-slot${item ? ' board-item-slot' : ''}`} aria-hidden="true"
    data-left={box.left} data-col={Math.max(0, Math.min(12, Math.round(box.left / COLUMN_STEP)))} data-top={box.top}
    style={{ translate: `${box.left}px ${box.top}px`, width: box.width, height: box.height }} />;
}

export type MoveTile = (item: ZoneItem, el: HTMLElement, e: PointerEvent<HTMLElement>) => void;

// Capture at the zone so this also works for terminal output rendered through a portal.
// Only the heading moves the tile. The editor, thread handoff and actions keep their gestures.
export function tilePress(items: readonly ZoneItem[], move: MoveTile, e: PointerEvent<HTMLElement>) {
  const target = e.target as Element;
  if (!target.closest('.mb-head, .wf-map-meta, .wf-map > h3, .wf-history > button, .tn-kicker, .tn-title, .run-actions, .board-preview-row > button:first-child')
    || target.closest('button:not(.mb-title, .wf-history > button, .board-preview-row > button:first-child), input, textarea, a')) return;
  const tile = target.closest<HTMLElement>('[data-movable-tile]');
  const item = tile && items.find(it => it.id === tile.dataset.movableTile);
  if (item && tile.firstElementChild instanceof HTMLElement) move(item, tile.firstElementChild, e);
}

export function ZoneItemsLayer({ items, placed, hand, zone, refFor }: {
  items: readonly ZoneItem[]; placed: ReadonlyMap<string, Box>; hand: ItemLive | null; zone: string; refFor(id: string): (el: HTMLElement | null) => void;
}) {
  const slot = hand?.over?.place.zone === zone && placed.get(hand.id);
  return <>
    {items.map(it => {
      const at = hand?.id === it.id && hand.over !== undefined ? hand.rest : placed.get(it.id);
      if (!at) return null;
      return <div key={it.id} ref={refFor(it.id)} className={`board-item-tile${dropFrom.has(it.id) ? ' is-dropped' : ''}`}
        data-movable-tile={it.onPlace || it.automatic || it.id.startsWith('thread:') ? it.id : undefined}
        data-outside={it.outside || undefined} data-left={at.left} data-top={at.top} style={{ translate: `${at.left}px ${at.top}px` }}>{it.node}</div>;
    })}
    {slot && <DropSlot box={slot} item />}
  </>;
}
