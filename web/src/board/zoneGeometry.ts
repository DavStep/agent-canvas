// The same board-pixel rectangles drive drawing, drop feedback and the zone's outer bounds.
import { COLUMN_GAP, COLUMN_STEP, COLUMN_W, MAX_SLOT_COLUMNS, type CardFrame } from '../../../shared/cardSlots.ts';
import { CARD_GAP, stackCards, type StackItem } from '../canvas/stackCards.ts';
import { flowZone, type ItemTile } from './flowItems.ts';
import type { TileBox } from '../canvas/zoneFlow.ts';

import type { ConversationSection } from '../canvas/conversationSections.ts';

export interface Box { left: number; top: number; width: number; height: number }
export const INFRA_WIDTH = 172;
export const PREVIEW_ID = '\0preview';

export function zoneGeometry(cards: StackItem[], preview: TileBox | null, tiles: ItemTile[],
  frames: Record<string, CardFrame> = {}, available = Infinity, sections?: ConversationSection[],
  { heldId, orchestrator }: { heldId?: string; orchestrator?: string | null } = {}) {
  const columns = stackCards(cards);
  const headers: { name: ConversationSection['name']; box: Box; divider: boolean }[] = [];
  const cardById = new Map(cards.map(card => [card.id, card]));
  const notes = new Map<string, ItemTile[]>();
  const fixed: { id: string; box: Box; resizedAt: number }[] = [];
  const boxes = new Map<string, Box>();
  const unanchored: ItemTile[] = [];
  const anchors = new Set([...cards.filter(c => c.id !== heldId).map(c => c.id), ...tiles.filter(t => !t.beside).map(t => t.id)]);
  for (const tile of tiles) {
    if (tile.beside && anchors.has(tile.beside)) {
      const group = notes.get(tile.beside) ?? [];
      group.push(tile);
      notes.set(tile.beside, group);
    } else unanchored.push(tile);
  }
  // Resolve the original compacted slots for layouts written before pixel placement.
  const legacy = unanchored.filter(tile => tile.left === undefined);
  const oldPreview = preview && preview.left === undefined ? preview : null;
  const old = legacy.length || oldPreview ? flowZone(cards, oldPreview, legacy,
    Math.max(1, Math.floor((available + COLUMN_GAP) / COLUMN_STEP))) : null;
  for (const tile of preview ? [...unanchored, { ...preview, id: PREVIEW_ID }] : unanchored) {
    const saved = tile.id === PREVIEW_ID ? old?.tile : old?.items.get(tile.id);
    fixed.push({ id: tile.id, resizedAt: tile.resizedAt ?? 0, box: { left: tile.left ?? (saved?.col ?? tile.col) * COLUMN_STEP,
      top: tile.left === undefined ? saved?.top ?? tile.top : tile.top, width: tile.width, height: tile.height } });
  }
  for (const card of cards) {
    const frame = Object.hasOwn(frames, card.id) ? frames[card.id] : undefined;
    if (!sections && frame && card.id !== heldId && card.id !== orchestrator) fixed.push({ id: card.id, resizedAt: frame.resizedAt ?? 0, box: { ...frame, height: frame.height || card.cardH } });
  }
  let width = 0;
  let height = 0;
  function put(id: string, box: Box) {
    boxes.set(id, box);
    width = Math.max(width, box.left + box.width);
    height = Math.max(height, box.top + box.height);
  }
  function place(id: string, requested: Box, fullRow = false) {
    // The preferred width wraps automatic rows. Explicit positions grow the zone to fit.
    const left = requested.left;
    const body = { ...requested, left, top: 0 };
    const group = [{ id, box: body }];
    const side = left + body.width + COLUMN_GAP;
    const attached = notes.get(id) ?? [];
    const beside = attached.every(tile => side + tile.width <= available);
    let offset = beside ? 0 : body.height + CARD_GAP;
    for (const tile of attached) {
      group.push({ id: tile.id, box: { left: beside ? side : left, top: offset, width: tile.width, height: tile.height } });
      offset += tile.height + CARD_GAP;
    }
    // Each horizontal intersection forbids a vertical interval for the whole group.
    // Merge those in order so skipping one obstacle cannot land in an earlier one.
    const intervals: [number, number][] = [];
    for (const { box } of group) {
      for (const o of boxes.values()) {
        if (!fullRow && (box.left >= o.left + o.width || o.left >= box.left + box.width)) continue;
        intervals.push([o.top - box.top - box.height - CARD_GAP, o.top + o.height + CARD_GAP - box.top]);
      }
    }
    let top = requested.top;
    for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
      if (top <= start) break;
      top = Math.max(top, end);
    }
    if (!fullRow && top - requested.top > CARD_GAP && group.length === 1) {
      // Skimming a neighbour's edge should take a few pixels sideways, not jump an entire row.
      const nearby = [...boxes.values()].filter(o => requested.top < o.top + o.height && requested.top + body.height > o.top);
      const edges = nearby.flatMap(o => [o.left - body.width, o.left + o.width])
        .filter(x => x >= 0 && Math.abs(x - left) <= CARD_GAP && x + body.width <= Math.max(available, left + body.width))
        .sort((a, b) => Math.abs(left - a) - Math.abs(left - b));
      const beside = edges.find(x => nearby.every(o => x + body.width <= o.left || x >= o.left + o.width));
      if (beside !== undefined) { body.left = beside; top = requested.top; }
    }
    for (const entry of group) put(entry.id, { ...entry.box, top: top + entry.box.top });
  }
  // Reserve the project corner before resolving any saved frames, notes or live drop targets.
  const anchor = orchestrator ? cardById.get(orchestrator) : undefined;
  if (anchor) {
    const frame = frames[anchor.id];
    place(anchor.id, { left: 0, top: 0, width: frame?.width ?? COLUMN_W, height: frame?.height || anchor.cardH });
  }
  fixed.sort((a, b) => b.resizedAt - a.resizedAt || a.box.top - b.box.top || a.box.left - b.box.left || a.id.localeCompare(b.id));
  for (const entry of fixed) place(entry.id, entry.box);
  const hasCardFrames = Object.keys(frames).length > 0;
  const widthOf = (id: string) => cardById.get(id)?.compact ? INFRA_WIDTH : frames[id]?.width ?? COLUMN_W;
  function layout(group: string[][], origin: number, starts?: number[]) {
    let bottom = origin;
    group.forEach((column, col) => {
      let top = origin;
      for (const id of column) {
        if (id === heldId || (boxes.has(id) && id !== anchor?.id)) continue;
        // In sections a saved frame provides dimensions. Its manual coordinates
        // remain on disk and take effect again in manual mode.
        const frame = Object.hasOwn(frames, id) ? frames[id] : undefined;
        const box = { left: starts?.[col] ?? col * COLUMN_STEP, top, width: widthOf(id), height: frame?.height || cardById.get(id)!.cardH };
        if (id !== anchor?.id) {
          if (fixed.length || notes.size || hasCardFrames) place(id, box);
          else put(id, box);
        }
        const placed = boxes.get(id)!;
        top = placed.top + placed.height + CARD_GAP;
        bottom = Math.max(bottom, top - CARD_GAP);
        for (const note of notes.get(id) ?? []) {
          const neighbor = boxes.get(note.id)!;
          bottom = Math.max(bottom, neighbor.top + neighbor.height);
        }
      }
    });
    return bottom;
  }
  if (sections) {
    const count = Math.max(1, Math.min(Number.isFinite(available) ? MAX_SLOT_COLUMNS : 3, Math.floor((available + COLUMN_GAP) / COLUMN_STEP),
      Math.max(1, ...sections.map(section => section.families.reduce((n, family) => n + family.length, 0)))));
    let top = 0;
    const rowWidth = count * COLUMN_STEP - COLUMN_GAP;
    for (const section of sections) {
      // If every chat is recent, its band starts below the anchored project card.
      const families = section.name === 'Recent conversations' && anchor
        ? section.families.map(family => family.filter(id => id !== anchor.id)).filter(family => family.length)
        : section.families;
      if (!families.length) continue;
      if (section.name !== 'Priority') {
        const key = '\0section:' + section.name;
        const divider = section !== sections[0];
        place(key, { left: 0, top, width: rowWidth, height: 30 }, divider);
        const box = boxes.get(key)!;
        headers.push({ name: section.name, box, divider });
        top = box.top + box.height + CARD_GAP;
      }
      let row: string[][] = [], starts: number[] = [];
      let nextLeft = 0;
      const finishRow = () => {
        top = layout(row, top, starts) + CARD_GAP;
        row = []; starts = []; nextLeft = 0;
      };
      // A dependency family starts together when it fits. Within a mixed family, keep
      // successive chips on the same line when the zone has enough room for the chain.
      for (const family of families) {
        const span = family.reduce((w, id) => w + widthOf(id) + COLUMN_GAP, -COLUMN_GAP);
        const mixedChain = family.some(id => cardById.get(id)?.compact) && !cardById.get(family[0]!)?.compact;
        if (row.length && nextLeft + span > rowWidth && !(mixedChain && span > rowWidth)) finishRow();
        for (let i = 0; i < family.length; i++) {
          const id = family[i]!;
          let needed = widthOf(id);
          if (cardById.get(id)?.compact && (i === 0 || !cardById.get(family[i - 1]!)?.compact)) {
            for (let j = i + 1; j < family.length && cardById.get(family[j]!)?.compact; j++) needed += COLUMN_GAP + INFRA_WIDTH;
            needed = Math.min(needed, rowWidth);
          }
          if (row.length && nextLeft + needed > rowWidth) finishRow();
          starts.push(nextLeft);
          row.push([id]);
          nextLeft += widthOf(id) + COLUMN_GAP;
        }
      }
      if (row.length) finishRow();
      top += 16 - CARD_GAP;
    }
    for (const header of headers) boxes.delete('\0section:' + header.name);
  } else layout(columns, 0);
  return { columns, boxes, width, height, headers };
}
