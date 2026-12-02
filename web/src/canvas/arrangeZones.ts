import { needsOwner } from '../../../shared/attention.ts';
import type { ZoneGroup } from '../components/JumpBox.tsx';
import type { Conversations } from './conversations.ts';
import type { ZoneBox } from './resolveOverlaps.ts';
import type { ZoneMove } from './tidyZones.ts';

type Point = ZoneMove['from'];
type Link = { from: string; to: string };

/** Pack measured zone frames. Card slots and free board items are outside this operation. */
export function arrangeMoves(
  boxes: ZoneBox[], groups: ZoneGroup[], saved: Map<string, Point | null>, aspect: number,
  gap: number, conversations?: Conversations, links: Link[] = [],
): ZoneMove[] {
  if (!boxes.length) return [];
  const pins = new Set(conversations?.pins);
  const owners = new Map<string, string>();
  const rank = new Map(groups.map(({ zone, cards }) => {
    let priority = false, activity = 0;
    for (const card of cards) {
      owners.set(card.id, zone.id);
      priority ||= pins.has(card.id) || needsOwner(card);
      activity = Math.max(activity, conversations?.messages[card.id] ?? 0, card.lastPromptAt ?? 0, card.completedAt ?? 0,
        card.stateSince, card.startedAt);
    }
    return [zone.id, { priority, activity }];
  }));
  const neighbours = new Map<string, Set<string>>();
  for (const { from, to } of links) {
    const a = owners.get(from), b = owners.get(to);
    if (!a || !b || a === b) continue;
    for (const [id, other] of [[a, b], [b, a]] as const) {
      if (!neighbours.has(id)) neighbours.set(id, new Set());
      neighbours.get(id)!.add(other);
    }
  }
  const ordered = [...boxes].sort((a, b) => {
    const left = rank.get(a.id)!, right = rank.get(b.id)!;
    return Number(right.priority) - Number(left.priority) || right.activity - left.activity || a.id.localeCompare(b.id);
  });
  const area = boxes.reduce((sum, b) => sum + (b.w + gap) * (b.h + gap), 0);
  const widest = Math.max(...boxes.map(b => b.w));
  const ideal = Math.sqrt(area * aspect);
  // A single width can miss a second column by just a few pixels. Compare a few
  // skylines by the zoom at which the owner will actually see the result.
  const widths = new Set([1, 1.2, 1.5, 0.85].map(f => Math.max(widest, Math.ceil(ideal * f))));
  const layouts = [...widths].map(width => pack(ordered, width, gap, neighbours));
  const fitCost = (p: typeof layouts[number]) => Math.max(p.width / aspect, p.height);
  layouts.sort((a, b) => fitCost(a) - fitCost(b) || a.width * a.height - b.width * b.height);
  const moves: ZoneMove[] = [];
  for (const box of ordered) {
    const to = layouts[0]!.positions.get(box.id)!;
    const from = saved.get(box.id) ?? { x: box.x, y: box.y };
    if (from.x !== to.x || from.y !== to.y || box.x !== to.x || box.y !== to.y) moves.push({ id: box.id, from, to });
  }
  return moves;
}

function pack(ordered: ZoneBox[], width: number, gap: number, neighbours: Map<string, Set<string>>) {
  // Each span records the first clear y across part of the board. Try its left edge
  // and bridge any lower neighbours when a wide zone spans several columns.
  let spans = [{ left: 0, right: width + gap, top: 0 }];
  const centers = new Map<string, Point>();
  const positions = new Map<string, Point>();
  let previous: Point | undefined;
  let usedWidth = 0;
  for (const box of ordered) {
    let best: { x: number; y: number; width: number; distance: number } | undefined;
    const related = [...(neighbours.get(box.id) ?? [])].flatMap(id => centers.get(id) ?? []);
    for (let i = 0; i < spans.length; i++) {
      const x = spans[i]!.left, end = x + box.w + gap;
      if (end > width + gap) break;
      let y = previous?.y ?? 0;
      for (let j = i; j < spans.length && spans[j]!.left < end; j++) y = Math.max(y, spans[j]!.top);
      if (previous && y === previous.y && x <= previous.x) y += gap;
      const extent = Math.max(usedWidth, x + box.w);
      const distance = related.reduce((sum, p) => sum + Math.abs(x + box.w / 2 - p.x) + Math.abs(y + box.h / 2 - p.y), 0);
      if (!best || y < best.y || (y === best.y && (extent < best.width || (extent === best.width && distance < best.distance)))) {
        best = { x, y, width: extent, distance };
      }
    }
    const { x, y } = best!;
    const end = x + box.w + gap;
    spans = [
      ...spans.filter(s => s.right <= x),
      { left: x, right: end, top: y + box.h + gap },
      ...spans.filter(s => s.right > end).map(s => ({ ...s, left: Math.max(s.left, end) })),
    ];
    usedWidth = best!.width;
    previous = { x, y };
    centers.set(box.id, { x: x + box.w / 2, y: y + box.h / 2 });
    positions.set(box.id, previous);
  }
  return { width: usedWidth, height: Math.max(...spans.map(s => s.top)) - gap, positions };
}
