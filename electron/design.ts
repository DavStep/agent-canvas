// The design boards' MCP server in the main process (docs/design-mcp.md): the host its tools run
// against (server/design/tools.ts), the owner's selection as the board editor reports it, and the
// hidden page that draws a layer for a screenshot. Sessions get the server beside the browser's
// (server/browser/offer.ts combineOffers).
import { BrowserWindow, ipcMain, type IpcMainEvent } from 'electron';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ApprovalAnswer } from '../shared/chat.ts';
import type { BoardSelection, MindBoardsApi } from '../shared/mindBoards.ts';
import type { SafetyLevel } from '../shared/safety.ts';
import { projectFolders } from '../server/agent/projectFolders.ts';
import type { OwnerAsk } from '../server/browser/offer.ts';
import { DesignMcpHub } from '../server/design/hub.ts';
import type { DesignHost } from '../server/design/tools.ts';
import { CHANNELS } from './ipc.ts';

type Boards = Required<Pick<MindBoardsApi, 'list' | 'read' | 'update' | 'undo' | 'assetFile' | 'comments' | 'comment'>>;
export interface DesignMainOptions {
  background?: DesignHost['background'];
  boards(): Boards | null;
  /** The project folders on the canvas, as the board store accepts them. */
  roots(): string[];
  /** The page's address with a query (the app's own origin, or the dev server's). */
  pageUrl(query: string): string;
  trusted(e: IpcMainEvent): boolean;
  safety(cardId: string): SafetyLevel | null;
  findAssets?: import('../server/agent/projectAssets.ts').FindAssets;
  ask(cardId: string, ask: OwnerAsk): Promise<ApprovalAnswer>;
  version: string;
}

/** The largest screenshot, in pixels a side. */
const MAX_SIDE = 8000;

export function createDesignMain(opts: DesignMainOptions) {
  /** A project's own key: its main checkout, so a worktree's session and the zone's editor agree. */
  const keys = new Map<string, Promise<string>>();
  const keyOf = (root: string) => {
    let k = keys.get(root);
    if (!k) { k = projectFolders(root).then(r => r[0] ?? root, () => root); keys.set(root, k); }
    return k;
  };
  const selections = new Map<string, BoardSelection>();
  /** Sessions the owner let edit boards for the rest of the session ("Always allow"). */
  const allowed = new Set<string>();

  const boards = (): Boards => {
    const b = opts.boards();
    if (!b) throw new Error('Agent canvas is still starting: try again in a moment.');
    return b;
  };

  let rendering: Promise<unknown> = Promise.resolve();
  /** One render at a time, each in a fresh hidden window that is gone after its capture. */
  function render(root: string, board: string, node: string | undefined, scale: number): Promise<Buffer> {
    const run = async () => {
      const view = await boards().read(root, board);
      const win = new BrowserWindow({
        show: false, width: 400, height: 300, frame: false, transparent: true, enableLargerThanScreen: true, useContentSize: true,
        webPreferences: { offscreen: true, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', e => e.preventDefault());
      try {
        await win.loadURL(opts.pageUrl('?design-render=1'));
        await win.webContents.executeJavaScript('new Promise(r => { const t = () => window.renderDesign ? r(true) : setTimeout(t, 20); t(); })');
        const job = JSON.stringify({ root, board: view, ...(node && { node }), scale });
        const size = await win.webContents.executeJavaScript(`window.renderDesign(${job})`) as { w: number; h: number };
        const w = Math.max(1, Math.min(MAX_SIDE, size.w)), h = Math.max(1, Math.min(MAX_SIDE, size.h));
        win.setContentSize(w, h);
        // The new size paints on the next frames.
        await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))))');
        const image = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
        return image.toPNG();
      } finally { win.destroy(); }
    };
    const next = rendering.then(run, run);
    rendering = next.catch(() => {});
    return next;
  }

  const host: DesignHost = {
    background: opts.background,
    findAssets: opts.findAssets,
    boards: {
      list: (r) => boards().list(r), read: (r, i) => boards().read(r, i), update: (r, p, by) => boards().update(r, p, by), undo: (r, i, by) => boards().undo(r, i, by),
      assetFile: (r, i, a) => boards().assetFile(r, i, a), comments: (r, i) => boards().comments(r, i), comment: (r, i, p, by) => boards().comment(r, i, p, by),
    },
    async root(cwd) {
      const roots = opts.roots();
      const real = await fs.realpath(cwd).catch(() => path.resolve(cwd));
      const within = (r: string) => real === r || real.startsWith(r.endsWith('/') ? r : r + '/');
      // The deepest project folder it is in, as it is or through symlinks.
      const inside = [...roots].sort((a, b) => b.length - a.length);
      for (const r of inside) if (within(r) || within(await fs.realpath(r).catch(() => r))) return r;
      // A linked worktree somewhere else belongs to its checkout's project.
      const mine = await projectFolders(real).then(f => f[0], () => null);
      if (mine) for (const r of roots) if (await keyOf(r) === mine) return r;
      return null;
    },
    async selection(root) {
      const key = await keyOf(root);
      return selections.get(key) ?? null;
    },
    render,
    async exportDir(cardId) {
      const dir = path.join(os.tmpdir(), 'agent-canvas-design', createHash('sha256').update(cardId).digest('hex').slice(0, 16));
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      return dir;
    },
    writeFile: (file, data) => fs.writeFile(file, data, { mode: 0o600 }),
    async mayEdit(cardId, what) {
      // Strict asks the owner; Auto and Turbo edit, as the edit is local and undoable.
      if ((opts.safety(cardId) ?? 'auto') !== 'strict' || allowed.has(cardId)) return true;
      const answer = await opts.ask(cardId, { title: 'Edit a design board?', detail: `This session wants to ${what}. You can undo it on the board.`, alwaysLabel: 'design board edits, for this session' });
      if (answer === 'allowAlways') allowed.add(cardId);
      return answer !== 'deny';
    },
  };
  const hub = new DesignMcpHub(host, opts.version);

  return {
    host,
    hub,
    offer: hub.offer(),
    register(): void {
      ipcMain.on(CHANNELS.selectMindBoard, (e, root: unknown, board: unknown, nodes: unknown) => {
        if (!opts.trusted(e) || typeof root !== 'string' || typeof board !== 'string' || !Array.isArray(nodes)) return;
        const ids = nodes.filter((n): n is string => typeof n === 'string' && n.length <= 64).slice(0, 50);
        void keyOf(root).then(key => {
          if (ids.length) selections.set(key, { root, board, nodes: ids, at: Date.now() });
          else if (selections.get(key)?.board === board) selections.delete(key);
        });
      });
    },
    /** Test-only (the demo, AGENT_CANVAS_DEMO_DESIGN): gives the named demo sessions the stdio
        server a Codex or ACP session would get, in their own folders, and writes its command where
        the e2e test finds it (e2e/design.spec.ts). */
    async offerDemo(sessions: { id: string; cwd: string }[], file: string): Promise<void> {
      const out: Record<string, { command: string; args: string[] }> = {};
      for (const s of sessions) {
        const server = hub.stdio({ provider: 'claude', id: () => s.id, cwd: s.cwd });
        out[s.id] = { command: server.command, args: server.args };
      }
      await fs.writeFile(file, JSON.stringify(out), { mode: 0o600 });
    },
    stop(): void { hub.close(); },
  };
}
