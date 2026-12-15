// Group only the connected chats in a zone. The existing slots break ties between parallel
// steps, so two sources keep their reading order even when their activity changes.
import type { ZoneSlots } from '../../../shared/cardSlots.ts';
import { MAX_COLUMNS } from './cardSlots.ts';

type Dependency = { from: string; to: string };
export const dependencyKey = (edge: Dependency) => JSON.stringify([edge.from, edge.to]);

export function groupLinkedSlots(slots: ZoneSlots, links: readonly Dependency[], known?: ReadonlySet<string>): ZoneSlots {
  if (!links.some(edge => !known?.has(dependencyKey(edge)))) return slots;
  const locations = new Map(slots.columns.flatMap((column, col) => column.map((id, row) => [id, { col, row }] as const)));
  const neighbors = new Map<string, Set<string>>();
  const after = new Map<string, Set<string>>();
  const touched = new Set<string>();
  function add(map: Map<string, Set<string>>, id: string, other: string) {
    if (!map.has(id)) map.set(id, new Set());
    map.get(id)!.add(other);
  }
  for (const edge of links) {
    const { from, to } = edge;
    if (slots.frames?.[from]?.outside || slots.frames?.[to]?.outside) continue;
    if (!locations.has(from) || !locations.has(to) || from === to) continue;
    add(neighbors, from, to);
    add(neighbors, to, from);
    add(after, to, from);
    if (!known?.has(dependencyKey(edge))) touched.add(from);
  }
  if (!touched.size) return slots;

  const columns = slots.columns.map(col => [...col]);
  const visited = new Set<string>();
  const readingOrder = (a: string, b: string) => {
    const p = locations.get(a)!;
    const q = locations.get(b)!;
    return p.row - q.row || p.col - q.col;
  };
  for (const first of [...touched].sort(readingOrder)) {
    if (visited.has(first)) continue;
    const family = new Set([first]);
    for (const id of family) {
      visited.add(id);
      for (const other of neighbors.get(id)!) family.add(other);
    }
    // A column per dependency stage. Long chains continue down the final column.
    const placed = new Set<string>();
    const ordered = [...family].sort(readingOrder);
    const stages: string[][] = [];
    const rank = new Map<string, number>();
    function parentRow(id: string) {
      const parents = after.get(id);
      if (!parents?.size) return 0;
      let sum = 0;
      for (const parent of parents) sum += rank.get(parent)!;
      return sum / parents.size;
    }
    while (placed.size < family.size) {
      const ready = ordered.filter(id => !placed.has(id) && [...after.get(id) ?? []].every(parent => placed.has(parent)));
      if (!ready.length) break; // A stale cyclic snapshot leaves this family where it was.
      // Children follow the order of their parents. Parallel branches can then run straight
      // across to the next stage, even if recency placed the children in reverse order.
      ready.sort((a, b) => parentRow(a) - parentRow(b) || readingOrder(a, b));
      ready.forEach((id, index) => rank.set(id, index));
      const col = Math.min(stages.length, MAX_COLUMNS - 1);
      (stages[col] ??= []).push(...ready);
      for (const id of ready) placed.add(id);
    }
    if (placed.size !== family.size) continue;
    const left = Math.min(MAX_COLUMNS - stages.length, ...ordered.map(id => locations.get(id)!.col));
    // Insert at the first occupied row, keeping unrelated cards in their own columns and order.
    const row = Math.min(...columns.flatMap(col => col.flatMap((id, i) => family.has(id) ? [i] : [])));
    for (let col = 0; col < columns.length; col++) columns[col] = columns[col]!.filter(id => !family.has(id));
    stages.forEach((stage, i) => (columns[left + i] ??= []).splice(row, 0, ...stage));
  }
  while (columns.length && !columns.at(-1)!.length) columns.pop();
  return { ...slots, columns };
}
