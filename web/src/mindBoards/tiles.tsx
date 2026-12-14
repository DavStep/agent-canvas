// Mind boards on the project board: each project zone carries its shown boards as tiles among its
// sessions, edited in place (BoardEditor's tile), and one of them can be expanded into the full
// editor. A project's list and shown boards are read on start and after each change to one of
// its boards; an open tile also reads its own board again, so edits show while it is mounted.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TILE_HEAD, TILE_MAX_AUTO, TILE_MAX_AUTO_H, TILE_MIN_H, TILE_MIN_W, type BoardSummary, type BoardTile, type BoardView } from '../../../shared/mindBoards.ts';
import { extentOf } from '../../../shared/designBoard.ts';
import type { ZoneItem } from '../board/ZoneItems.tsx';
import { loadEditor, type OpenBoard } from './loadEditor.ts';
import './mindBoards.css';

/** A tile's size on the canvas: the owner's width and height when they set them. Otherwise the
    board at native size up to TILE_MAX_AUTO (or the zone's width), scaled to it beyond that, and
    as tall as that makes it, up to TILE_MAX_AUTO_H. The board pans and zooms inside it. */
export function tileSize(board: BoardView, saved?: BoardTile, available?: number): { width: number; height: number } {
  const ext = extentOf(board.nodes);
  const w = Math.max(TILE_MIN_W, saved?.width ?? Math.min(ext.w + 2, TILE_MAX_AUTO, available ?? Infinity));
  const k = Math.min(1, (w - 2) / ext.w);
  const h = saved?.height ?? Math.min(TILE_MAX_AUTO_H, TILE_HEAD + ext.h * k + 2);
  return { width: Math.round(w), height: Math.max(TILE_MIN_H, Math.round(h)) };
}
const shown = (b: BoardSummary) => b.tile?.shown !== false;

interface Project { boards: BoardSummary[]; views: Map<string, OpenBoard> }
type Expanded = OpenBoard & { root: string; inspect?: string };

/** `roots`: each project zone's folder, by zone id. */
export function useMindBoardTiles(roots: ReadonlyMap<string, string>): {
  zoneItems(zoneId: string, available?: number): ZoneItem[];
  overlay: ReactNode;
} {
  const [projects, setProjects] = useState<ReadonlyMap<string, Project>>(() => new Map());
  const [expanded, setExpanded] = useState<Expanded | null>(null);
  const folders = useMemo(() => [...new Set(roots.values())].sort(), [roots]);
  const key = folders.join('\n');

  const load = useCallback(async (root: string) => {
    const bridge = window.canvas;
    if (!bridge?.listMindBoards) return;
    try {
      const boards = await bridge.listMindBoards(root);
      // Read fresh: a tile mounts from this when its zone is painted again.
      const views = new Map<string, OpenBoard>();
      for (const b of boards.filter(shown)) {
        const view = await loadEditor(bridge.readMindBoard(root, b.id)).catch(() => null);
        if (view) views.set(b.id, view);
      }
      setProjects(old => new Map(old).set(root, { boards, views }));
    } catch { /* a folder that is not a project on this Mac: no boards */ }
  }, []);
  useEffect(() => {
    for (const root of folders) void load(root);
    setProjects(old => {
      const kept = [...old].filter(([root]) => folders.includes(root));
      return kept.length === old.size ? old : new Map(kept);
    });
  }, [key, load]);
  useEffect(() => window.canvas?.onMindBoard?.(change => {
    const mine = folders.filter(root => root === change.root);
    for (const root of mine.length ? mine : folders) void load(root);
  }), [key, load]);

  const zoneItems = useCallback((zoneId: string, available?: number): ZoneItem[] => {
    const root = roots.get(zoneId);
    const project = root ? projects.get(root) : undefined;
    if (!root || !project) return [];
    return project.boards.filter(b => project.views.has(b.id)).map(b => {
      const { board, BoardEditor } = project.views.get(b.id)!;
      const { width, height } = tileSize(board, b.tile, available);
      const tile = {
        width, height,
        onExpand: (inspect?: string) => {
          void window.canvas!.readMindBoard(root, b.id).then(board => setExpanded({ root, board, BoardEditor, inspect }), () => {});
        },
        onHide: () => { void window.canvas!.setMindBoardTile(root, b.id, { shown: false }); },
        onResize: (width: number, height: number) => { void window.canvas!.setMindBoardTile(root, b.id, { width, height }); },
      };
      return { id: `mind-board:${b.id}`, automatic: true, col: 0, top: 0, width, height,
        node: <BoardEditor key={`${root}\n${b.id}`} initial={board} root={root} tile={tile} /> };
    });
  }, [roots, projects]);

  const overlay = expanded && createPortal(<expanded.BoardEditor key={`${expanded.root}\n${expanded.board.id}\n${expanded.inspect ?? ''}`}
    initial={expanded.board} root={expanded.root} inspectFirst={expanded.inspect} onClose={() => setExpanded(null)} />, document.body);
  return { zoneItems, overlay };
}
