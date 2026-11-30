import { flowZone, type ItemTile, type PlacedTile } from '../board/flowItems.ts';
import { CARD_GAP, type StackItem } from './stackCards.ts';
import type { TileBox } from './zoneFlow.ts';
import type { ConversationSection } from './conversationSections.ts';

export const SECTION_HEADER = 30;
export const SECTION_GAP = 16;

/** Tile coordinates stay relative to the common cards area. Each band runs the existing
 * collision solver, including side-by-side thread notes, before the next band starts. */
export function flowSections(sections: ConversationSection[], cards: StackItem[], preview: TileBox | null, images: ItemTile[]) {
  const byId = new Map(cards.map(card => [card.id, card]));
  const groups = sections.map(section => ({
    name: section.name,
    cards: section.ids.flatMap(id => byId.has(id) ? [byId.get(id)!] : []),
  })).filter(group => group.cards.length);
  if (!groups.length) groups.push({ name: 'Recent conversations', cards: [] });
  const count = Math.max(1, Math.min(3, Math.max(...groups.map(g => g.cards.length))));
  const bands = [];
  const placed = new Map<string, PlacedTile>();
  let tile: PlacedTile | null = null;
  let top = 0;
  let remaining = images;
  let remainingPreview = preview;
  for (const [index, group] of groups.entries()) {
    const slots = group.cards.map((c, i) => ({ ...c, col: i % count }));
    const heights = Array<number>(count).fill(0);
    for (const c of slots) heights[c.col] = heights[c.col]! + c.cardH + CARD_GAP;
    const header = group.cards.length ? SECTION_HEADER : 0;
    const origin = top + header;
    const bottom = origin + Math.max(0, ...heights);
    const last = index === groups.length - 1;
    const belongs = (t: TileBox) => last || t.top < bottom;
    const local = (t: TileBox) => ({ ...t, top: Math.max(0, t.top - origin) });
    const ids = new Set(group.cards.map(c => c.id));
    const mine = remaining.filter(t => t.beside && byId.has(t.beside) ? ids.has(t.beside) : belongs(t));
    const used = new Set(mine.map(t => t.id));
    remaining = remaining.filter(t => !used.has(t.id));
    const showPreview = remainingPreview && belongs(remainingPreview) ? local(remainingPreview) : null;
    if (showPreview) remainingPreview = null;
    const flow = flowZone(slots, showPreview, mine.map(t => ({ ...t, ...local(t) })));
    for (const [id, pos] of flow.items) placed.set(id, { ...pos, top: origin + pos.top });
    if (flow.tile) tile = { ...flow.tile, top: origin + flow.tile.top };
    bands.push({ name: group.name, header, columns: flow.columns });
    const height = Math.max(0, ...flow.columns.map(col => col.reduce((h, entry, i) =>
      h + (i ? CARD_GAP : 0) + ('id' in entry ? byId.get(entry.id)!.cardH : entry.gap), 0)));
    top = origin + height + SECTION_GAP;
  }
  return { bands, items: placed, tile };
}
