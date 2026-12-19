import type { RunView } from '../../../shared/runs.ts';
import type { ZoneSlots } from '../../../shared/cardSlots.ts';
import type { SessionView, ZoneLayout } from '../../../shared/types.ts';

export type BoardRun = RunView & { board: NonNullable<RunView['board']> };
export const memberOf = (run: RunView, id: string) => run.node === id || run.edges.some(e => e.from === id);

/** Project the saved grid before wrapping columns. Ungrouping recovers the original slots and frames. */
export function parentSlots(slots: ZoneSlots | undefined, folded: ReadonlyMap<string, BoardRun>): ZoneSlots | undefined {
  if (!slots || !folded.size) return slots;
  const keep = (id: string) => !folded.has(id);
  const columns = slots.columns.map(col => col.filter(keep)).filter((col, i) => col.length || !slots.columns[i]!.length);
  return { ...slots, columns, earlier: slots.earlier.filter(keep) };
}

/** A launch, queued message or subsequent turn is not a second home for a worker.
 * Fold only the copy in this board's parent zone, independently of live status. */
export function boardGrouping(runs: readonly RunView[] | undefined, groups: { zone: ZoneLayout; cards: SessionView[] }[]) {
  const boards = new Map<string, BoardRun>();
  const byZone = new Map<string, BoardRun[]>();
  const folded = new Map<string, BoardRun>();
  const cardsByZone = new Map<string, SessionView[]>();
  const parent = new Map<string, ZoneLayout>();
  const result = { boards, byZone, folded, cardsByZone, parent };
  if (!runs?.some(r => r.board)) return result;
  for (const run of runs) {
    if (!run.board) continue;
    const group = groups.find(g => g.zone.id === run.board!.zoneId) ?? groups.find(g => g.zone.id === `folder:${run.folder}`);
    if (!group) continue;
    // The destination and each prerequisite occupy exactly one slot and count once.
    const members = new Set([run.node]);
    const edges = run.edges.filter(({ from }) => {
      if (members.has(from)) return false;
      members.add(from);
      return true;
    });
    const board = { ...run, edges, board: run.board };
    boards.set(run.id, board);
    parent.set(run.id, group.zone);
    const list = byZone.get(group.zone.id) ?? [];
    list.push(board);
    byZone.set(group.zone.id, list);
    for (const s of group.cards) {
      if (members.has(s.id) && !folded.has(s.id)) folded.set(s.id, board);
    }
  }
  for (const { zone, cards } of groups) {
    if (byZone.has(zone.id)) cardsByZone.set(zone.id, cards.filter(s => !folded.has(s.id)));
  }
  return result;
}
