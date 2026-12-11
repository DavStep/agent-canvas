// Version 3 layers end to end in plain headless Chromium: the real editor and stylesheet over the
// real board store, edited by a session through the canvas_design tools (server/design), and the
// hidden screenshot page (DesignRender.tsx) drawing a layer. The owner's click on a layer is what
// get_design_context then reads. Set DESIGN_LAYERS_EVIDENCE to a folder to keep the screenshots.
import { build, type Plugin } from 'esbuild';
import { chromium, type Page } from 'playwright-core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { createMindBoards } from '../../../electron/mindBoards.ts';
import { DesignMcpHub } from '../../../server/design/hub.ts';
import type { BoardChange, BoardSelection, CommentPatch, MindPatch } from '../../../shared/mindBoards.ts';

const rootDir = path.resolve(import.meta.dirname, '../../..');
const evidence = process.env.DESIGN_LAYERS_EVIDENCE;
const STYLES = ['theme.css', 'app.css', 'overlays.css', 'mindBoards/mindBoards.css'];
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
import { installDesignRender } from './web/src/mindBoards/DesignRender.tsx';
const listeners = new Set();
window.pushChange = c => listeners.forEach(l => l(c));
window.canvas = {
  readMindBoard: (root, id) => window.bridge('read', [id]),
  updateMindBoard: (root, patch) => window.bridge('update', [patch]),
  undoMindBoard: (root, id) => window.bridge('undo', [id]),
  mindBoardComments: (root, id) => window.bridge('comments', [id]),
  commentMindBoard: (root, id, patch) => window.bridge('comment', [id, patch]),
  selectMindBoard: (root, id, nodes) => { void window.bridge('select', [id, nodes]); },
  onMindBoard: cb => { listeners.add(cb); return () => listeners.delete(cb); },
};
const el = document.getElementById('root');
if (location.search.includes('render')) installDesignRender(el);
else { const app = createRoot(el); window.openBoard = board => app.render(<BoardEditor initial={board} root="/project" onClose={() => {}} />); }
`;

async function openPage(page: Page, script: string, html: string, query = '') {
  await page.route('http://board.local/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    if (url.pathname.startsWith('/css/')) return route.fulfill({ path: path.join(rootDir, 'web/src', url.pathname.slice(5)), contentType: 'text/css' });
    return route.fallback();
  });
  await page.goto('http://board.local/' + query, { waitUntil: 'commit' }).catch(() => {});
}

it.skipIf(!testBrowserReady())('draws a session\'s layers, sends the owner\'s selection to get_design_context, pins comments and renders a screenshot page', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'design-layers-ui-')));
  const root = path.join(dir, 'project');
  await fs.mkdir(path.join(root, 'art'), { recursive: true });
  await fs.copyFile(path.join(rootDir, 'build/icon.png'), path.join(root, 'art/logo.png'));
  let push: (c: BoardChange) => void = () => {};
  const boards = createMindBoards({
    dataDir: path.join(dir, 'boards'), roots: () => [root], pick: async () => [], attachment: async () => null, artifact: async () => null,
    fetchFile: async url => new Response(new Uint8Array(await fs.readFile(fileURLToPath(url)))),
    onChange: c => push(c),
  });
  let selection: BoardSelection | null = null;
  const hub = new DesignMcpHub({
    boards, root: async () => root, selection: async () => selection, render: async () => Buffer.alloc(0),
    exportDir: async () => dir, writeFile: async () => {}, mayEdit: async () => true,
  });
  const session = { provider: 'claude' as const, id: () => 'session', cwd: root };
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await hub.call(session, name, args);
    if (r.isError) throw new Error(r.text);
    return r.text;
  };

  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  const shots = evidence ?? path.join(dir, 'shots');
  await fs.mkdir(shots, { recursive: true });
  try {
    const out = await build({ stdin: { contents: fixture, loader: 'tsx', resolveDir: rootDir }, bundle: true, write: false, format: 'esm', jsx: 'automatic',
      plugins: [fixtureMedia], define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty' } });
    const script = out.outputFiles[0]!.text;
    const html = `<!doctype html><html lang="en"><head>${STYLES.map(f => `<link rel="stylesheet" href="/css/${f}">`).join('')}
      <style>body{margin:0;background:var(--background)} .mb-editor{transition:none}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;
    const media = async (page: Page) => page.route(u => u.host === 'board.local' && u.pathname === '/media', async r => {
      const q = new URL(r.request().url()).searchParams;
      q.set('root', root);
      const res = await boards.serve(new Request('canvas-media://mind-board/?' + q));
      return r.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? undefined, body: Buffer.from(await res.arrayBuffer()) });
    });

    // A session designs a small sign-in screen with a component, an instance and variables.
    await tool('use_design', {
      id: 'signin', name: 'Sign in',
      variables: { modes: ['Light', 'Dark'], set: { surface: { type: 'color', values: { Light: '#ffffff', Dark: '#17181c' } }, ink: { type: 'color', values: { Light: '#16181d', Dark: '#f2f3f5' } } } },
      nodes: [
        { id: 'button', kind: 'frame', text: 'Button', x: 40, y: 60, component: { name: 'Button' }, layout: { mode: 'row', padding: 12, justify: 'center' }, box: { fill: '#3b6cff', radius: 10 }, code: { source: 'src/ui/Button.tsx', name: 'Button' } },
        { id: 'button-label', parent: 'button', kind: 'text', text: 'Continue', font: { size: 15, weight: 600, color: '#ffffff' } },
        { id: 'screen', kind: 'frame', text: 'Sign in · Dark', x: 300, y: 60, w: 360, sizing: { w: 'fixed' }, mode: 'Dark', layout: { mode: 'column', gap: 16, padding: 28, align: 'stretch' }, box: { fill: '{surface}', radius: 16, shadow: 'soft' } },
        { id: 'logo', parent: 'screen', text: 'Logo', source: { projectFile: 'art/logo.png' }, w: 48, sizing: { w: 'fixed' } },
        { id: 'title', parent: 'screen', kind: 'text', text: 'Welcome back', font: { size: 26, weight: 700, color: '{ink}' } },
        { id: 'hint', parent: 'screen', kind: 'text', text: 'Sign in to keep your boards in sync.', font: { size: 14, color: '#9aa1ad' } },
        { id: 'divider', parent: 'screen', kind: 'shape', shape: { type: 'rect', fill: '#2a2d35' }, h: 1 },
        { id: 'go', parent: 'screen', kind: 'frame', instanceOf: 'button', text: 'Continue' },
      ],
    });
    await tool('use_design', { id: 'signin', nodes: [{ id: 'go-button-label', text: 'Sign in' }] });

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await media(page);
    await page.exposeFunction('bridge', async (op: string, args: unknown[]) => {
      if (op === 'read') return boards.read(root, args[0] as string);
      if (op === 'update') return boards.update(root, args[0] as MindPatch, 'owner');
      if (op === 'undo') return boards.undo(root, args[0] as string, 'owner');
      if (op === 'comments') return boards.comments(root, args[0] as string);
      if (op === 'comment') return boards.comment(root, args[0] as string, args[1] as CommentPatch, 'owner');
      if (op === 'select') { const nodes = args[1] as string[]; selection = nodes.length ? { root, board: args[0] as string, nodes, at: Date.now() } : null; }
      return null;
    });
    push = c => { void page.evaluate(change => (window as unknown as { pushChange(c: unknown): void }).pushChange(change), c).catch(() => {}); };
    await openPage(page, script, html);
    await page.waitForFunction(() => typeof (window as unknown as { openBoard?: unknown }).openBoard === 'function');
    await page.evaluate(b => (window as unknown as { openBoard(b: unknown): void }).openBoard(b), await boards.read(root, 'signin'));
    await page.getByRole('button', { name: 'Fit' }).click();
    const title = page.locator('[data-mind-node="title"]');
    await title.waitFor();
    // The variable in the Dark mode paints the screen and its title.
    expect(await page.locator('[data-mind-node="screen"]').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(23, 24, 28)');
    expect(await title.evaluate(el => getComputedStyle(el).color)).toBe('rgb(242, 243, 245)');
    expect(await page.locator('[data-mind-node="go-button-label"]').textContent()).toBe('Sign in');
    await page.screenshot({ path: path.join(shots, '1-layers-in-editor.png') });

    // The owner clicks the title: the session's context is that layer.
    await title.click();
    await expect.poll(() => selection?.nodes).toEqual(['title']);
    const code = await tool('get_design_context');
    expect(code).toContain('>Welcome back</p>');
    expect(code).toContain('text-[var(--ink,#f2f3f5)]');

    // A comment from the session shows as a pin with its thread.
    await tool('add_comment', { board: 'signin', add: [{ text: 'Should the hint be shorter?', node: 'hint' }] });
    const pin = page.getByRole('button', { name: 'Comment thread, 1 comment' });
    await pin.waitFor();
    await pin.click();
    await page.getByText('Should the hint be shorter?').waitFor();
    await page.screenshot({ path: path.join(shots, '2-comment-thread.png') });
    expect(errors).toEqual([]);

    // The screenshot page draws the screen frame alone at 2×.
    const render = await context.newPage();
    await media(render);
    await openPage(render, script, html, '?render');
    await render.waitForFunction(() => typeof (window as unknown as { renderDesign?: unknown }).renderDesign === 'function');
    const job = { root, board: await boards.read(root, 'signin'), node: 'screen', scale: 2 };
    const size = await render.evaluate(j => (window as unknown as { renderDesign(j: unknown): Promise<{ w: number; h: number }> }).renderDesign(j), job);
    expect(size.w).toBe(720);
    await render.setViewportSize({ width: size.w, height: size.h });
    await render.locator('.ly-render[data-ready]').waitFor();
    expect(await render.locator('.ly-render [data-mind-node]').count()).toBe(0);
    await render.screenshot({ path: path.join(shots, '3-screenshot-page.png'), omitBackground: true });
  } finally {
    await browser.close();
    if (!evidence) await fs.rm(dir, { recursive: true, force: true });
  }
}, 60_000);
