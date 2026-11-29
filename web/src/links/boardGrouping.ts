import type { RunView } from '../../../shared/runs.ts';
import type { SessionView, ZoneLayout } from '../../../shared/types.ts';

export type BoardRun = RunView & { board: NonNullable<RunView['board']> };
export const memberOf = (run: RunView, id: string) => run.node === id || run.edges.some(e => e.from === id);

/** Fold only the copy in the parent zone. Other zones, unrelated links and subsequent work
 * keep their session cards. The saved card slots never change when folding or unfolding. */
export function boardGrouping(runs: readonly RunView[] | undefined, groups: { zone: ZoneLayout; cards: SessionView[] }[]) {
  const boards = new Map<string, BoardRun>();
  const byZone = new Map<string, BoardRun[]>();
  const folded = new Map<string, BoardRun>();
  const cardsByZone = new Map<string, SessionView[]>();
  const parent = new Map<string, ZoneLayout>();
  const result = { boards, byZone, folded, cardsByZone, parent };
  if (!runs?.some(r => r.board)) return result;
  const external = new Set(runs.filter(r => !r.board).flatMap(r => [r.node, ...r.edges.map(e => e.from)]));
  for (const run of runs) {
    if (!run.board) continue;
    const group = groups.find(g => g.zone.id === run.board!.zoneId) ?? groups.find(g => g.zone.id === `folder:${run.folder}`);
    if (!group) continue;
    const board = { ...run, board: run.board };
    boards.set(run.id, board);
    parent.set(run.id, group.zone);
    const list = byZone.get(group.zone.id) ?? [];
    list.push(board);
    byZone.set(group.zone.id, list);
    const members = new Set([run.node, ...run.edges.map(e => e.from)]);
    for (const s of group.cards) {
      if (!members.has(s.id) || external.has(s.id)) continue;
      if (run.board.result && s.stateSince > run.board.result.at && (s.state === 'working' || s.state === 'needs_you')) continue;
      folded.set(s.id, board);
    }
  }
  for (const { zone, cards } of groups) {
    if (byZone.has(zone.id)) cardsByZone.set(zone.id, cards.filter(s => !folded.has(s.id)));
  }
  return result;
}
