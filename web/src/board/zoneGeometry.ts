// The same board-pixel rectangles drive drawing, drop feedback and the zone's outer bounds.
import { COLUMN_GAP, COLUMN_STEP, COLUMN_W, type CardFrame } from '../../../shared/cardSlots.ts';
import { CARD_GAP, stackCards, type StackItem } from '../canvas/stackCards.ts';
import { flowZone, type ItemTile } from './flowItems.ts';
import type { TileBox } from '../canvas/zoneFlow.ts';

import { packRect, readingSlot, type ReadingRow } from './packRect.ts';
import type { ConversationSection } from '../canvas/conversationSections.ts';

export interface Box { outside?: true; left: number; top: number; width: number; height: number }
export const INFRA_WIDTH = 172;
export const PREVIEW_ID = '\0preview';

export function zoneGeometry(cards: StackItem[], preview: TileBox | null, tiles: ItemTile[],
  frames: Record<string, CardFrame> = {}, available = Infinity, sections?: ConversationSection[],
  { heldId, orchestrator, packedFamilies, focused }: { heldId?: string; orchestrator?: string | null; packedFamilies?: string[][]; focused?: boolean } = {}) {
  // Keep the same DOM columns while dragging. Outside items have no sort position
  // or intrinsic grid size. The overview shows everything in flow.
  const columns = stackCards(cards);
  const outside = new Map<string, Box>();
  const outsideTile = ({ left = 0, top, width, height }: TileBox): Box => ({ outside: true, left, top, width, height });
  if (focused) {
    for (const card of cards) {
      const frame = frames[card.id];
      if (frame?.outside && card.id !== heldId) outside.set(card.id, { ...frame, height: frame.height || card.cardH });
    }
    if (orchestrator && (outside.has(orchestrator) || orchestrator === heldId)) orchestrator = null;
    if (preview?.outside) {
      outside.set(PREVIEW_ID, outsideTile(preview));
      preview = null;
    }
    tiles = tiles.filter(tile => {
      if (!tile.outside) return true;
      outside.set(tile.id, outsideTile(tile));
      return false;
    });
    // A thread stays beside its source until it has its own placement.
    const nextTop = new Map<string, number>();
    tiles = tiles.filter(tile => {
      const source = tile.beside && outside.get(tile.beside);
      if (!source || !tile.beside) return true;
      const top = nextTop.get(tile.beside) ?? source.top;
      outside.set(tile.id, { outside: true, left: source.left + source.width + COLUMN_GAP, top, width: tile.width, height: tile.height });
      nextTop.set(tile.beside, top + tile.height + CARD_GAP);
      return false;
    });
  } else {
    if (preview?.outside) preview = { width: preview.width, height: preview.height, col: 0, top: 0 };
    tiles = tiles.map(t => t.outside ? { ...t, automatic: true } : t);
  }
  const gridCards = outside.size ? cards.filter(c => !outside.has(c.id)) : cards;
  const gridColumns = gridCards === cards ? columns : stackCards(gridCards);
  const headers: { name: ConversationSection['name']; box: Box; divider: boolean }[] = [];
  const cardById = new Map(cards.map(card => [card.id, card]));
  const notes = new Map<string, ItemTile[]>();
  const fixed: { id: string; box: Box; resizedAt: number }[] = [];
  const boxes = new Map<string, Box>();
  // A drop is classified by its top-left corner. The rest of a parked item can
  // cover a slot, including after resize or a later reflow. Reserve that space
  // without calling put(), so these anchors never set the grid's capacity or rim.
  for (const [id, box] of outside) {
    if (box.left + box.width > 0 && box.top + box.height > 0) boxes.set(id, box);
  }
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
  const automatic = unanchored.filter(tile => tile.automatic);
  const positioned = unanchored.filter(tile => !tile.automatic);
  const legacy = positioned.filter(tile => tile.left === undefined);
  const oldPreview = preview && preview.left === undefined ? preview : null;
  const old = legacy.length || oldPreview ? flowZone(gridCards, oldPreview, legacy,
    Math.max(1, Math.floor((available + COLUMN_GAP) / COLUMN_STEP))) : null;
  for (const tile of preview ? [...positioned, { ...preview, id: PREVIEW_ID }] : positioned) {
    const saved = tile.id === PREVIEW_ID ? old?.tile : old?.items.get(tile.id);
    fixed.push({ id: tile.id, resizedAt: tile.resizedAt ?? 0, box: { left: tile.left ?? (saved?.col ?? tile.col) * COLUMN_STEP,
      top: tile.left === undefined ? saved?.top ?? tile.top : tile.top, width: tile.width, height: tile.height } });
  }
  for (const card of cards) {
    const frame = Object.hasOwn(frames, card.id) ? frames[card.id] : undefined;
    if (!sections && frame && !frame.outside && !frame.sizeOnly && card.id !== heldId && card.id !== orchestrator) fixed.push({ id: card.id, resizedAt: frame.resizedAt ?? 0, box: { ...frame, height: frame.height || card.cardH } });
  }
  let width = 0;
  let height = 0;
  function put(id: string, box: Box) {
    boxes.set(id, box);
    width = Math.max(width, box.left + box.width);
    height = Math.max(height, box.top + box.height);
  }
  function withThreads(id: string, body: Box, limit: number) {
    const group = [{ id, box: body }];
    const side = body.left + body.width + COLUMN_GAP;
    const attached = notes.get(id) ?? [];
    const beside = attached.every(tile => side + tile.width <= limit);
    let offset = beside ? 0 : body.height + CARD_GAP;
    for (const tile of attached) {
      group.push({ id: tile.id, box: { left: beside ? side : body.left, top: offset, width: tile.width, height: tile.height } });
      offset += tile.height + CARD_GAP;
    }
    return group;
  }
  function place(id: string, requested: Box, rowWidth?: number) {
    const left = requested.left;
    const body = { ...requested, top: 0 };
    const group = withThreads(id, body, available);
    // Each horizontal intersection forbids a vertical interval for the whole group.
    // Merge those in order so skipping one obstacle cannot land in an earlier one.
    const intervals: [number, number][] = [];
    for (const { box } of group) {
      for (const o of boxes.values()) {
        if (box.left >= o.left + o.width || o.left >= box.left + (rowWidth ?? box.width)) continue;
        intervals.push([o.top - box.top - box.height - (o.outside ? 0 : CARD_GAP), o.top + o.height + CARD_GAP - box.top]);
      }
    }
    let top = requested.top;
    for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
      if (top <= start) break;
      top = Math.max(top, end);
    }
    if (!rowWidth && top - requested.top > CARD_GAP && group.length === 1) {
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
  const widthOf = (id: string) => cardById.get(id)?.compact ? INFRA_WIDTH : frames[id]?.width ?? COLUMN_W;
  const boxOf = (id: string) => ({ width: widthOf(id), height: frames[id]?.height || cardById.get(id)!.cardH });
  // An unsized zone uses its natural card columns, or the space its positioned items
  // already require. Feeding a measured rim back into this calculation prevents shrinkage.
  const naturalColumns = Math.max(1, sections ? Math.min(3, gridCards.length) : gridColumns.length);
  const capacity = Math.max(width, Number.isFinite(available) ? available : naturalColumns * COLUMN_STEP - COLUMN_GAP,
    ...automatic.map(tile => tile.width), ...gridCards.map(card => widthOf(card.id)));
  type Group = { id: string; box: Box }[];
  // Cards fill rows in their order; loose notes and previews still take the first free gap.
  let reading: ReadingRow | null = null;
  function pack(group: Group, span: number, tall: number, start: number) {
    const at = reading ? readingSlot(boxes.values(), span, tall, capacity, reading) : packRect(boxes.values(), span, tall, capacity, start);
    for (const { id, box } of group) put(id, { ...box, left: at.left + box.left, top: at.top + box.top });
    return at.top + tall;
  }
  function packTiles() {
    for (const tile of automatic) {
      const group = withThreads(tile.id, { left: 0, top: 0, width: tile.width, height: tile.height }, capacity);
      pack(group, Math.max(...group.map(g => g.box.left + g.box.width)), Math.max(...group.map(g => g.box.top + g.box.height)), 0);
    }
  }

  // Keep linked cards side by side when they fit. A long family wraps in order,
  // and a contiguous chain of compact operations can start on its own line.
  function packFamily(family: string[], start: number) {
    const members = family.filter(id => id !== heldId && !outside.has(id) && !boxes.has(id));
    let row: Group = [];
    let span = 0, tall = 0, bottom = start;
    function flush() {
      if (!row.length) return;
      bottom = pack(row, span, tall, start);
      start = bottom + CARD_GAP;
      row = []; span = 0; tall = 0;
    }
    for (let i = 0; i < members.length; i++) {
      const id = members[i]!;
      const group = withThreads(id, { left: 0, top: 0, ...boxOf(id) }, capacity);
      const w = Math.max(...group.map(g => g.box.left + g.box.width));
      let needed = w;
      if (cardById.get(id)?.compact && !cardById.get(members[i - 1]!)?.compact) {
        for (let j = i + 1; j < members.length && cardById.get(members[j]!)?.compact; j++) needed += COLUMN_GAP + INFRA_WIDTH;
      }
      if (row.length && span + COLUMN_GAP + needed > capacity) flush();
      const left = row.length ? span + COLUMN_GAP : 0;
      for (const entry of group) {
        entry.box.left += left;
        row.push(entry);
        tall = Math.max(tall, entry.box.top + entry.box.height);
      }
      span = left + w;
    }
    flush();
    return bottom;
  }

  // Rows start below the orchestrator (and its threads) rather than beside it.
  const anchorBoxes = () => anchor ? [anchor.id, ...(notes.get(anchor.id) ?? []).map(t => t.id)].flatMap(id => boxes.get(id) ?? []) : [];
  if (sections || packedFamilies) packTiles();
  if (sections) {
    let top = 0;
    for (const section of sections) {
      if (section.name !== 'Priority') {
        if (!section.families.some(f => f.some(id => id !== anchor?.id && !outside.has(id)))) continue;
        const key = '\0section:' + section.name;
        const divider = section !== sections[0];
        // A dividing rule spans the band. A leading heading only needs its text width.
        const headerWidth = divider ? Math.max(width, COLUMN_W) : COLUMN_W;
        const at = divider ? { left: 0, top } : packRect(boxes.values(), headerWidth, 30, capacity, top);
        place(key, { ...at, width: headerWidth, height: 30 }, divider ? capacity : undefined);
        const box = boxes.get(key)!;
        headers.push({ name: section.name, box, divider });
        top = box.top + box.height + CARD_GAP;
      }
      let bottom = top;
      if (anchor && section.families.some(f => f.includes(anchor.id))) {
        for (const id of [anchor.id, ...(notes.get(anchor.id) ?? []).map(t => t.id)]) {
          const box = boxes.get(id)!;
          bottom = Math.max(bottom, box.top + box.height);
        }
      }
      reading = { top, left: 0, bottom: top, under: anchorBoxes() };
      for (const family of section.families) bottom = Math.max(bottom, packFamily(family, top));
      top = bottom + 16;
    }
    for (const header of headers) boxes.delete('\0section:' + header.name);
  } else if (packedFamilies) {
    reading = { top: 0, left: 0, bottom: 0, under: anchorBoxes() };
    for (const family of packedFamilies) packFamily(family, 0);
  } else {
    // Existing manual slots retain their column and order. Generated diagrams have
    // no saved position and fill the gaps left by the cards and anchored items.
    const obstacles = boxes.size || notes.size || Object.keys(frames).length;
    gridColumns.forEach((column, col) => {
      let top = 0;
      for (const id of column) {
        if (id === heldId || (boxes.has(id) && id !== anchor?.id)) continue;
        if (id !== anchor?.id) {
          const box = { left: col * COLUMN_STEP, top, ...boxOf(id) };
          if (obstacles) place(id, box);
          else put(id, box);
        }
        const box = boxes.get(id)!;
        top = Math.max(top, box.top + box.height + CARD_GAP);
      }
    });
    packTiles();
  }
  // Fit includes the surrounding workspace without expanding the sortable grid.
  let left = 0, top = 0, right = width, bottom = height;
  for (const [id, box] of outside) {
    boxes.set(id, box);
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.left + box.width);
    bottom = Math.max(bottom, box.top + box.height);
  }
  const extent = outside.size ? { left, top, right, bottom } : null;
  return { columns, boxes, width, height, headers, extent };
}
