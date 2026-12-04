import type { ReactNode } from 'react';
import type { ItemTile } from './flowItems.ts';
import { dropFrom, type ItemLive } from './itemLive.ts';
import type { Box } from './zoneGeometry.ts';
import { zonePlace } from '../../../shared/boardItems.ts';
import { COLUMN_STEP } from '../../../shared/cardSlots.ts';

export interface ZoneItem extends ItemTile { node: ReactNode }

export function itemTilesFor(items: readonly ZoneItem[], hand: ItemLive | null, zone: string): ItemTile[] {
  const tiles: ItemTile[] = [];
  for (const it of items) {
    if (hand?.id === it.id && hand.over !== undefined) continue;
    const { id, col, left, top, resizedAt, width, height, beside, automatic } = it;
    tiles.push({ id, col, left, top, resizedAt, width, height, beside, automatic, ...(hand?.id === id ? { ...hand.anchor, ...hand.size } : undefined) });
  }
  const over = hand?.over;
  if (over?.zone === zone && hand) {
    tiles.push({ id: hand.id, ...zonePlace(zone, over.x, over.y), width: over.width, height: over.height });
    if (hand.home !== zone && hand.attached) tiles.push(...hand.attached);
  }
  return tiles;
}

export function DropSlot({ box, item }: { box: Box; item?: boolean }) {
  return <i className={`board-tile-slot${item ? ' board-item-slot' : ''}`} aria-hidden="true"
    data-left={box.left} data-col={Math.min(12, Math.round(box.left / COLUMN_STEP))} data-top={box.top}
    style={{ translate: `${box.left}px ${box.top}px`, width: box.width, height: box.height }} />;
}

export function ZoneItemsLayer({ items, placed, hand, zone, refFor }: {
  items: readonly ZoneItem[]; placed: ReadonlyMap<string, Box>; hand: ItemLive | null; zone: string; refFor(id: string): (el: HTMLElement | null) => void;
}) {
  const slot = hand?.over?.zone === zone && placed.get(hand.id);
  return <>
    {items.map(it => {
      const at = hand?.id === it.id && hand.over !== undefined ? hand.rest : placed.get(it.id);
      if (!at) return null;
      return <div key={it.id} ref={refFor(it.id)} className={`board-item-tile${dropFrom.has(it.id) ? ' is-dropped' : ''}`}
        data-left={at.left} data-top={at.top} style={{ translate: `${at.left}px ${at.top}px` }}>{it.node}</div>;
    })}
    {slot && <DropSlot box={slot} item />}
  </>;
}
