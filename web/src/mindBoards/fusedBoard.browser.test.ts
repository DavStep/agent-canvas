// The mind board fused into the project board, in plain headless Chromium: the real Zone with
// session cards and the board's tile (useMindBoardTiles), on a zoomed canvas, against the real
// board store and the project tools on the real in-process MCP server. An agent's edits appear in
// the tile; the owner edits in place, restyles, resizes it freely, zooms and pans inside it, expands and hides it. Set
// DESIGN_BOARD_EVIDENCE to a folder to keep the screenshots and a recording.
import { build, type Plugin } from 'esbuild';
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { createMindBoards } from '../../../electron/mindBoards.ts';
import { agentExtras } from '../../../server/agent/agent.ts';
import { projectProfile, type ProjectActions } from '../../../server/agent/project.ts';
import type { CanvasApi } from '../../../server/agent/tools.ts';
import type { BoardChange, BoardTile, MindPatch } from '../../../shared/mindBoards.ts';

const rootDir = path.resolve(import.meta.dirname, '../../..');
const evidence = process.env.DESIGN_BOARD_EVIDENCE;
const STYLES = ['theme.css', 'app.css', 'overlays.css', 'board/board.css', 'explorer/explorer.css', 'artifacts/artifacts.css', 'mindBoards/mindBoards.css'];
const CANVAS_ZOOM = 0.85;

const fixtureMedia: Plugin = {
  name: 'fixture-media', setup(b) {
    b.onLoad({ filter: /shared[\\/]mindBoards\.ts$/ }, async a => ({
      loader: 'ts', contents: (await fs.readFile(a.path, 'utf8')).replace("'canvas-media://mind-board/?'", "'http://board.local/media?'"),
    }));
  },
};
const fixture = `
import React, { useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { Zone } from './web/src/components/Zone.tsx';
import { MindBoards } from './web/src/mindBoards/MindBoards.tsx';
import { useMindBoardTiles } from './web/src/mindBoards/tiles.tsx';
import { session } from './web/src/testSession.ts';
const listeners = new Set();
window.pushChange = c => listeners.forEach(l => l(c));
window.canvas = {
  listMindBoards: () => window.bridge('list', []),
  readMindBoard: (root, id) => window.bridge('read', [id]),
  updateMindBoard: (root, patch) => window.bridge('update', [patch]),
  undoMindBoard: (root, id) => window.bridge('undo', [id]),
  setMindBoardTile: (root, id, tile) => window.bridge('tile', [id, tile]),
  importMindBoardMedia: async () => { throw new Error('not in this test'); },
  pickMindBoardMedia: (root, id) => window.bridge('read', [id]),
  removeMindBoard: async () => {},
  onMindBoard: cb => { listeners.add(cb); return () => listeners.delete(cb); },
};
const cards = [
  session({ id: 'one', name: 'Restyle the Boards panel', state: 'working', cwd: '/project', folder: 'p' }),
  session({ id: 'two', name: 'Review the Paper variant', state: 'needs_you', need: 'question', cwd: '/project', folder: 'p' }),
  session({ id: 'three', name: 'Capture the panel screenshot', lastAnswer: 'Saved design/boards-panel.png', cwd: '/project', folder: 'p' }),
];
function Board() {
  const roots = useMemo(() => new Map([['folder:p', '/project']]), []);
  const tiles = useMindBoardTiles(roots);
  return <main className="workspace" style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
    <div className="board" style={{ position: 'absolute', inset: 0, transform: 'scale(${CANVAS_ZOOM})', transformOrigin: '0 0' }}>
      <Zone zone={{ id: 'folder:p', name: 'agent-canvas', kind: 'folder', folder: 'p' }} sessions={cards} sessionCount={cards.length}
        boardItems={tiles.zoneItems('folder:p')} at={{ x: 32, y: 40 }} now={0} selectedId={null} onSelect={() => {}} />
    </div>{tiles.overlay}</main>;
}
const app = createRoot(document.getElementById('root'));
window.showPanel = () => app.render(<div style={{ width: 300, background: 'var(--sidebar)' }}>
  <style>{'.mb-library svg.i { flex: none; display: block; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }'}</style>
  <MindBoards root="/project" revision={0} /></div>);
window.showBoard = () => app.render(<Board />);
`;

it.skipIf(!testBrowserReady())('shows the project’s mind board as a tile among its sessions, live with agent edits and editable in place', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'fused-board-')));
  const root = path.join(dir, 'project');
  await fs.mkdir(path.join(root, 'design'), { recursive: true });
  let push: (c: BoardChange) => void = () => {};
  const boards = createMindBoards({
    dataDir: path.join(dir, 'boards'), roots: () => [root], pick: async () => [], attachment: async () => null, artifact: async () => null,
    fetchFile: async url => new Response(new Uint8Array(await fs.readFile(fileURLToPath(url)))),
    // The page names its project "/project".
    onChange: c => push({ ...c, root: '/project' }),
  });
  const profile = projectProfile({ folder: root, connection: 'claude-api' }, { mindBoards: boards } as unknown as ProjectActions);
  const server = (agentExtras({ cwd: path.join(dir, 'agent'), api: {} as CanvasApi })(root, profile)!.mcpServers!.canvas as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'orchestrator', version: '1.0.0' });
  await client.connect(a);
  const agent = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    if (r.isError) throw new Error(r.content[0]!.text);
  };
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  const shots = evidence ?? path.join(dir, 'shots');
  await fs.mkdir(shots, { recursive: true });
  try {
    const script = (await build({ stdin: { contents: fixture, loader: 'tsx', resolveDir: rootDir }, bundle: true, write: false, format: 'esm', jsx: 'automatic',
      plugins: [fixtureMedia], define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty' } })).outputFiles[0]!.text;
    const html = `<!doctype html><html lang="en"><head>${STYLES.map(f => `<link rel="stylesheet" href="/css/${f}">`).join('')}
      <style>body{margin:0;background:var(--background)} .mb-editor{transition:none}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(evidence && { recordVideo: { dir: shots, size: { width: 1440, height: 900 } } }) });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route(u => u.host === 'board.local', async r => {
      const url = new URL(r.request().url());
      if (url.pathname === '/fixture.js') return r.fulfill({ contentType: 'text/javascript', body: script });
      if (url.pathname.startsWith('/css/')) return r.fulfill({ path: path.join(rootDir, 'web/src', url.pathname.slice(5)), contentType: 'text/css' });
      if (url.pathname === '/media') {
        url.searchParams.set('root', root);
        const res = await boards.serve(new Request('canvas-media://mind-board/?' + url.searchParams));
        return r.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? undefined, body: Buffer.from(await res.arrayBuffer()) });
      }
      return r.fulfill({ contentType: 'text/html', body: html });
    });
    await page.exposeFunction('bridge', async (op: string, args: unknown[]) => {
      if (op === 'read') return boards.read(root, args[0] as string);
      if (op === 'update') return boards.update(root, args[0] as MindPatch, 'owner');
      if (op === 'undo') return boards.undo(root, args[0] as string, 'owner');
      if (op === 'tile') return boards.setTile(root, args[0] as string, args[1] as BoardTile);
      return boards.list(root);
    });
    await page.goto('http://board.local/');
    await page.waitForFunction(() => typeof (window as unknown as { showBoard?: unknown }).showBoard === 'function');
    push = c => { void page.evaluate(change => (window as unknown as { pushChange(c: unknown): void }).pushChange(change), c).catch(() => {}); };
    const beat = () => evidence ? page.waitForTimeout(1100) : Promise.resolve();
    const shot = (name: string) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });

    // The project screen the agent will take apart: the app's own Boards panel.
    await page.evaluate(() => (window as unknown as { showPanel(): void }).showPanel());
    await page.getByRole('button', { name: '＋ New board' }).click();
    await page.getByLabel('Board name').fill('Onboarding flow');
    await page.locator('.mb-library').screenshot({ path: path.join(root, 'design/boards-panel.png') });

    // The project board, before any mind board: the zone and its sessions.
    await page.evaluate(() => (window as unknown as { showBoard(): void }).showBoard());
    await page.locator('[data-card-id="one"]').waitFor();
    await beat();

    // "Put the Boards panel on a design board": the tile appears in the zone, beside the sessions.
    const ref = 'web/src/mindBoards/MindBoards.tsx', screen = { projectFile: 'design/boards-panel.png' };
    await agent('upsert_mind_board', { id: 'boards-panel', name: 'Boards panel redesign',
      nodes: [
        { id: 'source', kind: 'frame', text: 'Source', x: 40, y: 48 },
        { id: 'screenshot', parent: 'source', text: 'design/boards-panel.png', source: screen, w: 300 },
        { id: 'components', kind: 'frame', text: 'Components', x: 420, y: 48 },
        { id: 'title', parent: 'components', text: 'Panel title', ui: { type: 'heading', label: 'Mind boards', ref } },
        { id: 'new-board', parent: 'components', text: 'New board', ui: { type: 'button', label: '＋ New board', tone: 'secondary', ref } },
        { id: 'name-field', parent: 'components', text: 'Board name field', ui: { type: 'input', label: 'Board name', detail: 'Onboarding flow', state: 'focus', ref } },
        { id: 'create', parent: 'components', text: 'Create', ui: { type: 'button', label: 'Create', tone: 'secondary', ref } },
        { id: 'cancel', parent: 'components', text: 'Cancel', ui: { type: 'button', label: 'Cancel', tone: 'secondary', ref } },
        { id: 'board-list', parent: 'components', text: 'Board list', ui: { type: 'list', items: ['Launch moodboard', 'Playtest review', 'Trail notes'], ref } },
      ],
      arrange: [{ frame: 'source' }, { frame: 'components', columns: 2 }] });
    const tile = page.locator('[data-mind-board="boards-panel"]');
    await tile.getByRole('button', { name: 'Frame Components, 6 parts' }).waitFor();
    await expect.poll(() => tile.locator('.mb-part.is-image img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    // It sits in the zone with the cards, which flow around it.
    const zoneBox = (await page.locator('.zone').boundingBox())!, tileBox = (await tile.boundingBox())!;
    expect(tileBox.x).toBeGreaterThanOrEqual(zoneBox.x);
    expect(tileBox.x + tileBox.width).toBeLessThanOrEqual(zoneBox.x + zoneBox.width + 1);
    for (const id of ['one', 'two', 'three']) {
      const card = (await page.locator(`[data-card-id="${id}"]`).boundingBox())!;
      expect(card.y >= tileBox.y + tileBox.height - 1 || card.y + card.height <= tileBox.y + 1 || card.x >= tileBox.x + tileBox.width - 1).toBe(true);
    }
    await beat();
    await shot('fused-1-agent-sheet.png');

    // "Make a Paper version beside it and drop Cancel from it": both land in the tile as they are saved.
    await agent('upsert_mind_board', { id: 'boards-panel', variants: [{ from: 'components', id: 'paper', name: 'Paper · Components', style: { preset: 'paper' } }] });
    await tile.getByRole('button', { name: 'Frame Paper · Components, 6 parts' }).waitFor();
    await beat();
    await agent('upsert_mind_board', { id: 'boards-panel', removeNodes: ['paper-cancel'], arrange: [{ frame: 'paper', columns: 2 }] });
    await tile.getByRole('status').filter({ hasText: 'Agent: Remove “Cancel”' }).waitFor();
    await tile.getByRole('button', { name: 'Frame Paper · Components, 5 parts' }).waitFor();
    await beat();
    await shot('fused-2-agent-variant.png');

    // In place, at the canvas's zoom: a dragged part moves by what the pointer moved, in board units.
    const before = (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-create')!;
    const body = tile.locator('[data-mind-node="paper-create"] .mb-part-body');
    const k = await tile.locator('.mb-plane').evaluate(el => el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth);
    expect(k).toBeLessThan(CANVAS_ZOOM);
    const box = (await body.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 10, box.y + 8 + 40, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-create')!.y).not.toBe(before.y);
    const after = (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-create')!;
    expect(Math.abs(after.y - before.y - 40 / k)).toBeLessThan(2);
    expect(after.x).toBe(before.x);
    // The selection's actions float over the tile; ⌘Z takes the move back.
    await tile.getByRole('button', { name: 'Connections' }).waitFor();
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-create')).toEqual(before);

    // Select the source frame and make a Candy style beside it from the tile.
    await tile.getByRole('button', { name: 'Frame Components, 6 parts' }).click();
    await tile.getByRole('button', { name: 'New style…' }).click();
    await tile.getByRole('button', { name: 'Candy' }).click();
    await tile.getByRole('button', { name: /^Frame Candy · Components, 6 parts$/ }).waitFor();
    await beat();
    await page.locator('.zone').evaluate(el => el.scrollIntoView());
    await shot('fused-3-owner-candy.png');

    // The tile's corner resizes it on the canvas on both axes, in any ratio, and the size is kept.
    const start = (await tile.boundingBox())!;
    const wide = Math.round(start.width / CANVAS_ZOOM), high = Math.round(start.height / CANVAS_ZOOM);
    const corner = (await tile.locator('.mb-tile-resize').boundingBox())!;
    await tile.hover();
    await page.mouse.move(corner.x + 8, corner.y + 8);
    await page.mouse.down();
    await page.mouse.move(corner.x + 8 - 170, corner.y + 8 + 85, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await boards.list(root))[0]!.tile).toMatchObject({ width: wide - 200, height: high + 100 });
    await expect.poll(async () => Math.round((await tile.boundingBox())!.width)).toBe(Math.round((wide - 200) * CANVAS_ZOOM));
    await expect.poll(async () => Math.round((await tile.boundingBox())!.height)).toBe(Math.round((high + 100) * CANVAS_ZOOM));
    // The bottom edge makes it shorter alone; the width stays.
    const edge = (await tile.locator('.mb-tile-edge.is-y').boundingBox())!;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2 - 85, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await boards.list(root))[0]!.tile).toMatchObject({ width: wide - 200, height: high });
    await beat();
    await shot('fused-4-resized.png');

    // A pinch over the board zooms the board inside the tile, not the canvas; the board then runs
    // past the tile, and the wheel and a drag on its empty space move around inside it.
    const view = tile.locator('.mb-viewport');
    const placed = (await tile.boundingBox())!;
    const zoomLabel = () => tile.locator('.mb-tile-zoom').getByRole('button', { name: /^Zoom \d+%/ }).textContent();
    const fitLabel = await zoomLabel();
    const middle = (await view.boundingBox())!;
    await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
    await page.keyboard.down('Control');
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -40);
    await page.keyboard.up('Control');
    await expect.poll(zoomLabel).not.toBe(fitLabel);
    expect(parseInt((await zoomLabel())!)).toBeGreaterThan(parseInt(fitLabel!));
    await expect.poll(() => view.evaluate(el => el.scrollHeight > el.clientHeight && el.hasAttribute('data-no-pan'))).toBe(true);
    const scrolled = await view.evaluate(el => [el.scrollLeft, el.scrollTop]);
    await page.mouse.wheel(0, 120);
    await expect.poll(() => view.evaluate(el => el.scrollTop)).toBeGreaterThan(scrolled[1]!);
    // The canvas stayed where it was.
    expect((await tile.boundingBox())!).toEqual(placed);
    await beat();
    await shot('fused-4b-zoomed-in-tile.png');
    // Fit shows the whole board again.
    await tile.locator('.mb-tile-zoom').getByRole('button', { name: 'Fit' }).click();
    await expect.poll(zoomLabel).toBe(fitLabel);
    await expect.poll(() => view.evaluate(el => el.hasAttribute('data-no-pan'))).toBe(false);

    // Expand opens the full editor on the same board; Close comes back to the canvas.
    await tile.getByRole('button', { name: 'Expand' }).click();
    const dialog = page.locator('dialog.mb-editor');
    await dialog.getByRole('button', { name: /^Frame Candy · Components/ }).waitFor();
    await beat();
    await shot('fused-5-expanded.png');
    await dialog.getByRole('button', { name: 'Close board' }).click();
    await dialog.waitFor({ state: 'detached' });

    // A click on the tile's empty space clears the selection and brings the tools back.
    await tile.locator('.mb-viewport').click({ position: { x: 6, y: 6 } });
    await tile.getByRole('button', { name: 'New frame' }).waitFor();
    // Hide takes it off the board; it stays a board of the project.
    await tile.getByRole('button', { name: 'Hide from board' }).click();
    await tile.waitFor({ state: 'detached' });
    expect((await boards.list(root)).map(b => [b.id, b.tile?.shown])).toEqual([['boards-panel', false]]);
    await beat();
    expect(errors).toEqual([]);
    await context.close();
    if (evidence) {
      const video = (await fs.readdir(shots)).find(f => f.startsWith('page@') && f.endsWith('.webm'));
      if (video) await fs.rename(path.join(shots, video), path.join(shots, 'fused-board.webm'));
    }
  } finally {
    await browser.close();
    await client.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}, 90_000);
