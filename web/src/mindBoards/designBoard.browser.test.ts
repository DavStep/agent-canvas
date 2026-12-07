// The design board end to end in plain headless Chromium: the real editor and stylesheet, the real
// board store on disk behind a fixture bridge, and an orchestrator's edits through the project tools
// registered on the real in-process MCP server. Its first step screenshots the app's own Boards panel
// as the "project screen". Set DESIGN_BOARD_EVIDENCE to a folder to keep the screenshots, a recording
// and the example board.
import { build, type Plugin } from 'esbuild';
import { chromium, type Page } from 'playwright-core';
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
import type { BoardView, MindPatch } from '../../../shared/mindBoards.ts';

const rootDir = path.resolve(import.meta.dirname, '../../..');
const evidence = process.env.DESIGN_BOARD_EVIDENCE;
const STYLES = ['theme.css', 'app.css', 'overlays.css', 'explorer/explorer.css', 'artifacts/artifacts.css', 'mindBoards/mindBoards.css'];

/** The page's board media comes from the fixture origin instead of the app's canvas-media scheme. */
const fixtureMedia: Plugin = {
  name: 'fixture-media', setup(b) {
    b.onLoad({ filter: /shared[\\/]mindBoards\.ts$/ }, async a => ({
      loader: 'ts', contents: (await fs.readFile(a.path, 'utf8')).replace("'canvas-media://mind-board/?'", "'http://board.local/media?'"),
    }));
  },
};
const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BoardEditor } from './web/src/mindBoards/BoardEditor.tsx';
import { MindBoards } from './web/src/mindBoards/MindBoards.tsx';
const listeners = new Set();
window.pushChange = c => listeners.forEach(l => l(c));
window.canvas = {
  listMindBoards: () => window.bridge('list', []),
  readMindBoard: (root, id) => window.bridge('read', [id]),
  updateMindBoard: (root, patch) => window.bridge('update', [patch]),
  undoMindBoard: (root, id) => window.bridge('undo', [id]),
  importMindBoardMedia: (root, id, files, at) => window.bridge('import', [id, files.map(f => ({ name: f.name, data: Array.from(f.data) })), at]),
  pickMindBoardMedia: (root, id) => window.bridge('read', [id]),
  removeMindBoard: async () => {},
  onMindBoard: cb => { listeners.add(cb); return () => listeners.delete(cb); },
};
const app = createRoot(document.getElementById('root'));
// The explorer side panel's icon rule (explorer.css), without the panel's placement.
window.showPanel = () => app.render(<div style={{ width: 300, background: 'var(--sidebar)' }}>
  <style>{'.mb-library svg.i { flex: none; display: block; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }'}</style>
  <MindBoards root="/project" revision={0} /></div>);
window.closeBoard = () => app.render(<></>);
window.openBoard = board => app.render(<BoardEditor initial={board} root="/project" onClose={() => {}} />);
`;

async function bundle() {
  const out = await build({ stdin: { contents: fixture, loader: 'tsx', resolveDir: rootDir }, bundle: true, write: false, format: 'esm', jsx: 'automatic',
    plugins: [fixtureMedia], define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty' } });
  return out.outputFiles[0]!.text;
}

async function openPage(page: Page, script: string) {
  await page.route('http://board.local/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    if (url.pathname.startsWith('/css/')) return route.fulfill({ path: path.join(rootDir, 'web/src', url.pathname.slice(5)), contentType: 'text/css' });
    return route.fallback();
  });
  await page.goto('http://board.local/', { waitUntil: 'commit' }).catch(() => {});
}

it.skipIf(!testBrowserReady())('builds a component sheet from a project screen through MCP and shows each agent edit on the open board', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'design-board-ui-')));
  const root = path.join(dir, 'project');
  await fs.mkdir(path.join(root, 'design'), { recursive: true });
  const boards = createMindBoards({
    dataDir: path.join(dir, 'boards'), roots: () => [root], pick: async () => [], attachment: async () => null, artifact: async () => null,
    fetchFile: async url => new Response(new Uint8Array(await fs.readFile(fileURLToPath(url)))),
    onChange: c => { void pushed.then(push => push(c)); },
  });
  let release!: (push: (c: unknown) => void) => void;
  const pushed = new Promise<(c: unknown) => void>(r => { release = r; });
  // The connected orchestrator: the project tools on the real SDK MCP server, over an MCP client.
  const profile = projectProfile({ folder: root, connection: 'claude-api' }, { mindBoards: boards } as unknown as ProjectActions);
  const server = (agentExtras({ cwd: path.join(dir, 'agent'), api: {} as CanvasApi })(root, profile)!.mcpServers!.canvas as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'orchestrator', version: '1.0.0' });
  await client.connect(a);
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const agent = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, arguments: args });
    const r = await client.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    if (r.isError) throw new Error(r.content[0]!.text);
    return JSON.parse(r.content[0]!.text) as BoardView & { outline: string[] };
  };

  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  const shots = evidence ?? path.join(dir, 'shots');
  await fs.mkdir(shots, { recursive: true });
  try {
    const script = await bundle();
    const html = `<!doctype html><html lang="en"><head>${STYLES.map(f => `<link rel="stylesheet" href="/css/${f}">`).join('')}
      <style>body{margin:0;background:var(--background)} .mb-editor{transition:none}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;

    // 1. The project screen: the app's own Boards panel, rendered from its source, screenshotted.
    const panel = await browser.newPage({ viewport: { width: 420, height: 360 }, deviceScaleFactor: 2 });
    await panel.route('http://board.local/', r => r.fulfill({ contentType: 'text/html', body: html }));
    await panel.exposeFunction('bridge', async (op: string) => op === 'list'
      ? [{ id: 'launch', name: 'Launch moodboard' }, { id: 'playtest', name: 'Playtest review' }, { id: 'trail', name: 'Trail notes' }] : null);
    await openPage(panel, script);
    await panel.waitForFunction(() => typeof (window as unknown as { showPanel?: unknown }).showPanel === 'function');
    await panel.evaluate(() => (window as unknown as { showPanel(): void }).showPanel());
    await panel.getByRole('button', { name: 'Trail notes', exact: true }).waitFor();
    await panel.getByRole('button', { name: '＋ New board' }).click();
    await panel.getByLabel('Board name').fill('Onboarding flow');
    await panel.locator('.mb-library').screenshot({ path: path.join(root, 'design/boards-panel.png') });
    await panel.close();

    // 2. The board editor, recorded while the agent works on it.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(evidence && { recordVideo: { dir: shots, size: { width: 1440, height: 900 } } }) });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://board.local/', r => r.fulfill({ contentType: 'text/html', body: html }));
    await page.route(u => u.host === 'board.local' && u.pathname === '/media', async r => {
      // The page names the project as "/project"; the store knows its real folder.
      const q = new URL(r.request().url()).searchParams;
      q.set('root', root);
      const res = await boards.serve(new Request('canvas-media://mind-board/?' + q));
      return r.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? undefined, body: Buffer.from(await res.arrayBuffer()) });
    });
    await page.exposeFunction('bridge', async (op: string, args: unknown[]) => {
      if (op === 'read') return boards.read(root, args[0] as string);
      if (op === 'update') return boards.update(root, args[0] as MindPatch, 'owner');
      if (op === 'undo') return boards.undo(root, args[0] as string, 'owner');
      if (op === 'import') {
        const [id, files, at] = args as [string, { name: string; data: number[] }[], object];
        return boards.importMedia(root, id, files.map(f => ({ name: f.name, data: new Uint8Array(f.data) })), at);
      }
      return boards.list(root);
    });
    await openPage(page, script);
    await page.waitForFunction(() => typeof (window as unknown as { openBoard?: unknown }).openBoard === 'function');
    release(c => { void page.evaluate(change => (window as unknown as { pushChange(c: unknown): void }).pushChange(change), c).catch(() => {}); });
    const shot = (name: string) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });
    // In a recording, a pause after each step so a viewer can see it land.
    const beat = () => evidence ? page.waitForTimeout(1200) : Promise.resolve();

    const empty = await boards.update(root, { id: 'boards-panel', name: 'Boards panel redesign' }, 'owner');
    await page.evaluate(b => (window as unknown as { openBoard(b: unknown): void }).openBoard(b), empty);
    await page.getByText('Add a frame, text or media, or paste a screenshot.').waitFor();
    await beat();

    // "Put the Boards panel screenshot on a design board and lay its components out as a labelled sheet."
    const ref = 'web/src/mindBoards/MindBoards.tsx';
    const screen = { projectFile: 'design/boards-panel.png' };
    await agent('upsert_mind_board', {
      id: 'boards-panel',
      nodes: [
        { id: 'source', kind: 'frame', text: 'Source · Boards panel screenshot', x: 40, y: 48 },
        { id: 'screenshot', parent: 'source', text: 'design/boards-panel.png', source: screen, x: 32, y: 54, w: 420 },
        { id: 'components', kind: 'frame', text: 'Components', x: 600, y: 48 },
        { id: 'title', parent: 'components', text: 'Panel title', ui: { type: 'heading', label: 'Mind boards', ref } },
        { id: 'new-board', parent: 'components', text: 'New board', ui: { type: 'button', label: '＋ New board', tone: 'secondary', ref } },
        { id: 'name-field', parent: 'components', text: 'Board name field', ui: { type: 'input', label: 'Board name', detail: 'Onboarding flow', state: 'focus', ref } },
        { id: 'create', parent: 'components', text: 'Create', ui: { type: 'button', label: 'Create', tone: 'secondary', ref } },
        { id: 'cancel', parent: 'components', text: 'Cancel', ui: { type: 'button', label: 'Cancel', tone: 'secondary', ref } },
        { id: 'board-list', parent: 'components', text: 'Board list', ui: { type: 'list', items: ['Launch moodboard', 'Playtest review', 'Trail notes'], ref } },
        { id: 'form-region', parent: 'components', text: 'New board form', source: screen, crop: { x: 0, y: 0.16, w: 1, h: 0.33 }, w: 300 },
        { id: 'list-region', parent: 'components', text: 'Board rows', source: screen, crop: { x: 0, y: 0.49, w: 1, h: 0.46 }, w: 300 },
      ],
      arrange: [{ frame: 'source' }, { frame: 'components', columns: 2 }],
    });
    const components = page.getByRole('button', { name: 'Frame Components, 8 parts' });
    await components.waitFor();
    await page.getByRole('button', { name: 'Fit' }).click();
    await expect.poll(() => page.locator('.mb-part.is-region img').count()).toBe(2);
    await expect.poll(() => page.locator('.mb-part.is-image img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await beat();
    await shot('1-agent-sheet.png');

    // "Prepare another style beside it" and read the result back.
    await agent('upsert_mind_board', { id: 'boards-panel', variants: [{ from: 'components', id: 'paper', name: 'Paper · Components', style: { preset: 'paper' } }] });
    await page.getByRole('button', { name: 'Frame Paper · Components, 8 parts' }).waitFor();
    await page.getByRole('button', { name: 'Fit' }).click();
    const read = await agent('read_mind_board', { id: 'boards-panel' });
    expect(read.outline.filter(l => l.startsWith('  paper-'))).toHaveLength(8);
    const look = (sel: string) => page.locator(sel).evaluate(el => { const s = getComputedStyle(el); return [s.fontFamily.split(',')[0], s.backgroundColor]; });
    expect(await look('[data-mind-node="create"] .dc')).not.toEqual(await look('[data-mind-node="paper-create"] .dc'));
    await beat();
    await shot('2-paper-variant.png');

    // "Drop the Cancel button from the Paper version": exactly one part goes, the source keeps its own.
    await agent('upsert_mind_board', { id: 'boards-panel', removeNodes: ['paper-cancel'], arrange: [{ frame: 'paper', columns: 2 }] });
    await page.locator('[data-mind-node="paper-cancel"]').waitFor({ state: 'detached' });
    await page.getByRole('status').filter({ hasText: 'Agent: Remove “Cancel”' }).waitFor();
    expect(await page.locator('[data-mind-node="cancel"]').count()).toBe(1);
    await beat();
    await shot('3-agent-removed-cancel.png');

    // The owner moves a part by keyboard and drags another, then undoes the drag; the agent's work stays.
    const create = page.getByRole('button', { name: 'Create, button in Paper · Components' });
    await create.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-create')!.x).toBe(read.nodes.find(n => n.id === 'paper-create')!.x + 32);
    const before = (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-new-board')!;
    const body = page.locator('[data-mind-node="paper-new-board"] .mb-part-body');
    const box = (await body.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + 50, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-new-board')!.x).not.toBe(before.x);
    expect((await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-new-board')!.parent).toBe('paper');
    await beat();
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'paper-new-board')).toEqual(before);
    await beat();
    // Resize the screenshot by its corner: it keeps its ratio.
    await expect.poll(() => page.getByRole('button', { name: 'Close board' }).isEnabled()).toBe(true);
    await page.locator('[data-mind-node="screenshot"] .mb-part-body').click();
    await page.locator('[data-mind-node="screenshot"] .mb-resize').waitFor();
    const corner = (await page.locator('[data-mind-node="screenshot"] .mb-resize').boundingBox())!;
    await page.mouse.move(corner.x + 6, corner.y + 6);
    await page.mouse.down();
    await page.mouse.move(corner.x - 40, corner.y + 90, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'screenshot')!.w).toBeLessThan(420);
    const resized = (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'screenshot')!;
    expect(resized.h).toBeUndefined();
    expect(Math.abs(await page.locator('[data-mind-node="screenshot"]').evaluate(el => el.clientWidth / el.clientHeight) - resized.media!.w / resized.media!.h)).toBeLessThan(0.02);
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await boards.read(root, 'boards-panel')).nodes.find(n => n.id === 'screenshot')!.w).toBe(420);

    // The owner cuts a part out of the screenshot: it lands, named, in a frame beside it.
    await page.locator('[data-mind-node="screenshot"] .mb-part-body').dblclick();
    await page.getByRole('button', { name: 'Cut a part' }).click();
    const surface = (await page.getByTestId('region-surface').boundingBox())!;
    await page.mouse.move(surface.x + surface.width * 0.04, surface.y + surface.height * 0.03);
    await page.mouse.down();
    await page.mouse.move(surface.x + surface.width * 0.5, surface.y + surface.height * 0.15, { steps: 5 });
    await page.mouse.up();
    await page.getByLabel('Name this part').fill('Title region');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Back to board' }).click();
    await page.getByRole('button', { name: 'Frame Parts of design/boards-panel.png, 1 parts' }).waitFor();
    await beat();
    const cut = (await boards.read(root, 'boards-panel')).nodes.find(n => n.text === 'Title region')!;
    expect(cut).toMatchObject({ parent: 'screenshot-parts', asset: resized.asset });
    expect(cut.crop!.y).toBeLessThan(0.1);

    // A pasted screenshot lands in the selected frame; one undo takes it back.
    await page.getByRole('button', { name: 'Frame Parts of design/boards-panel.png, 1 parts' }).click();
    const png = [...await fs.readFile(path.join(root, 'design/boards-panel.png'))];
    await page.evaluate(bytes => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], 'Screenshot.png', { type: 'image/png' }));
      document.querySelector('dialog')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, png);
    await page.getByRole('button', { name: 'Frame Parts of design/boards-panel.png, 2 parts' }).waitFor();
    expect((await boards.read(root, 'boards-panel')).nodes.find(n => n.text === 'Screenshot.png')).toMatchObject({ parent: 'screenshot-parts' });
    await expect.poll(() => page.getByRole('button', { name: 'Close board' }).isEnabled()).toBe(true);
    await page.getByRole('button', { name: 'Undo Add “Screenshot.png”' }).click();
    await page.getByRole('button', { name: 'Frame Parts of design/boards-panel.png, 1 parts' }).waitFor();

    // Reopen from disk: the same ids, the same sheet, the agent's removal kept.
    const reopened = await createMindBoards({ dataDir: path.join(dir, 'boards'), roots: () => [root], pick: async () => [], attachment: async () => null, artifact: async () => null, fetchFile: async () => new Response(null) }).read(root, 'boards-panel');
    expect(reopened.nodes.map(n => n.id)).toEqual((await boards.read(root, 'boards-panel')).nodes.map(n => n.id));
    expect(reopened.nodes.map(n => n.id)).not.toContain('paper-cancel');
    await page.evaluate(() => (window as unknown as { closeBoard(): void }).closeBoard());
    await page.evaluate(b => (window as unknown as { openBoard(b: unknown): void }).openBoard(b), reopened);
    await page.getByRole('button', { name: 'Fit' }).click();
    await page.getByRole('button', { name: 'Frame Paper · Components, 7 parts' }).waitFor();
    await shot('4-reopened.png');
    // Native size: the Paper frame at 100%.
    await page.locator('.mb-zoom button[title="Actual size"]').click();
    await page.locator('[data-mind-node="paper"]').scrollIntoViewIfNeeded();
    await page.locator('[data-mind-node="paper"]').screenshot({ path: path.join(shots, '5-paper-native.png'), animations: 'disabled' });
    await page.locator('[data-mind-node="components"]').scrollIntoViewIfNeeded();
    await page.locator('[data-mind-node="components"]').screenshot({ path: path.join(shots, '5-source-components-native.png'), animations: 'disabled' });
    expect(errors).toEqual([]);
    await context.close();
    if (evidence) {
      await fs.writeFile(path.join(evidence, 'mcp-calls.json'), JSON.stringify(calls, null, 2));
      await fs.writeFile(path.join(evidence, 'board.json'), JSON.stringify(await boards.read(root, 'boards-panel'), null, 2));
      await fs.copyFile(path.join(root, 'design/boards-panel.png'), path.join(evidence, '0-project-screen.png'));
    }
  } finally {
    await browser.close();
    await client.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}, 60_000);
