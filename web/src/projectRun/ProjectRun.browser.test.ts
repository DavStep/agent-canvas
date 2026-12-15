// The actual empty folder zone in plain headless Chromium, with a fixture Run bridge.
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import type { RunPreviewCommand, PreviewState } from '../../../shared/bridge.ts';
import type { ProjectRunState, RunTarget } from '../../../shared/projectRun.ts';

const rootDir = path.resolve(import.meta.dirname, '../../..');
const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Zone } from './web/src/components/Zone.tsx';
import { projectRunGesture } from './electron/projectRunGesture.ts';
const gesture = projectRunGesture();
window.canvas = {
  onProjectRun(root, cb) { window.push = cb; return () => {}; }, projectRunWatch: async () => {},
  projectRunAction: (root, op) => {
    if (!gesture(root, op)) return Promise.reject(new Error('Owner click required'));
    return window.act(op);
  },
  onRunGuest: () => () => {},
  onRunPreview: (_id, cb) => { window.updatePreview = cb; return () => {}; }, projectRunPreview: (instance, root, cmd) => window.place(cmd),
};
const app = createRoot(document.querySelector('.board'));
window.draw = (x, y, width, name = 'Fixture') => app.render(<Zone projectFolder="/fixture" zone={{id:'folder:p',name,kind:'folder',folder:'p', size:{width,minHeight:96}}}
  sessions={[]} sessionCount={0} onTidy={()=>{}} onExplore={()=>{}} onNewSession={()=>{}} at={{x,y}} now={0} selectedId={null} onSelect={()=>{}}/>);
window.draw(24,32,430);
`;
it.skipIf(!testBrowserReady())('runs directly or selects a named target, guards clicks, edits invalid setup, and anchors terminal and preview as the board changes', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
    page.setDefaultTimeout(3500);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const bundle = await build({ stdin: { contents: fixture, loader: 'tsx', resolveDir: rootDir }, bundle: true, write: false,
      format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty' } });
    await page.setContent('<main class="workspace"><div class="board"></div></main>');
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'overlays.css', 'explorer/explorer.css', 'projectRun/projectRun.css', 'components/dropdown.css']) await page.addStyleTag({ path: path.join(rootDir, 'web/src', file) });
    await page.addStyleTag({ content: '.workspace{width:1040px;height:640px}.board{transform-origin:0 0}.zone{transition:none}' });
    const calls: string[] = [];
    const preview: PreviewState = { url: 'http://localhost:4321/', loading: false, error: null, canGoBack: false };
    await page.exposeFunction('place', (cmd: RunPreviewCommand) => {
      if (cmd.kind === 'open') calls.push('preview');
      if (cmd.kind === 'reload') { preview.error = null; calls.push('reload'); }
      return preview;
    });
    const terminal: RunTarget = { id: 'one', name: 'Check', type: 'terminal', command: 'pwd' };
    const env: RunTarget = { id: 'two', name: 'Staging', type: 'url', url: 'http://localhost:4321/' };
    const state: ProjectRunState = { selected: null, setup: { targets: [terminal], revision: 'a'.repeat(64), text: null }, results: [], output: '' };
    const push = () => page.evaluate(s => (window as unknown as { push(s: ProjectRunState): void }).push(s), state);
    await page.exposeFunction('act', async (op: { id: string; kind: string }) => {
      calls.push(op.kind + ' ' + op.id);
      const target = state.setup.targets.find(t => t.id === op.id)!;
      state.results = [{ target, status: target.type === 'url' ? 'open' : op.kind === 'stop' ? 'stopped' : 'running', instance: target.id, url: target.type !== 'terminal' ? target.url : undefined }];
      state.selected = op.id; state.output = 'Fixture terminal output';
      await push();
    });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
    await page.waitForFunction(() => typeof (window as unknown as { push?: unknown }).push === 'function');
    await push();
    const run = page.getByRole('button', { name: 'Run Check', exact: true });
    expect(await run.getAttribute('title')).toBe('Run Check');
    expect(await run.textContent()).toBe('');
    expect(await page.locator('.run-buttons button').count()).toBe(1);
    expect(await run.locator('circle').count()).toBe(0);
    const appearance = (el: Element) => {
      const { width, height, margin, backgroundColor, borderWidth, color, outline } = getComputedStyle(el);
      return { width, height, margin, backgroundColor, borderWidth, color, outline };
    };
    const folder = page.getByRole('button', { name: 'Files in Fixture' });
    expect(await run.evaluate(appearance)).toEqual(await folder.evaluate(appearance));
    const menu = page.getByRole('menu', { name: 'Run targets for Fixture' });
    const anchorName = (el: Element) => getComputedStyle(el).anchorName;
    expect(await run.evaluate(anchorName)).toBe('none');
    await run.focus();
    await page.keyboard.press('ArrowDown');
    await menu.getByRole('menuitem', { name: 'Edit run setup…' }).waitFor();
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    expect(await run.evaluate(el => el === document.activeElement)).toBe(true);
    await expect.poll(() => run.evaluate(anchorName)).toBe('none');
    await run.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Edit run setup…' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(calls).toEqual([]);
    await run.evaluate(el => (el as HTMLButtonElement).click());
    await page.getByRole('alert').filter({ hasText: 'Owner click required' }).waitFor();
    expect(calls).toEqual([]);
    await run.focus();
    await page.keyboard.press('Enter');
    const output = page.locator('.zone .pv-output');
    await output.waitFor();
    expect(await output.innerText()).toBe('Fixture terminal output');
    expect(calls).toEqual(['start one']);
    await run.locator('circle').waitFor();
    expect(await run.getAttribute('aria-description')).toContain('process is running');
    await page.getByRole('button', { name: 'Edit run setup…' }).waitFor();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await run.locator('circle').waitFor({ state: 'detached' });
    expect(await run.getAttribute('aria-description')).not.toContain('process is running');
    async function transform(pan: string, x: number, y: number, width: number, name?: string) {
      await page.evaluate(({ pan, x, y, width, name }) => {
        document.querySelector<HTMLElement>('.board')!.style.transform = pan;
        (window as unknown as { draw(x: number, y: number, width: number, name?: string): void }).draw(x, y, width, name);
      }, { pan, x, y, width, name });
    }
    async function inside(selector: string) {
      return page.locator(selector).evaluate(el => {
        const b = el.getBoundingClientRect(), z = el.closest('.zone')!.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && b.left >= z.left && b.right <= z.right && b.top >= z.top && b.bottom <= z.bottom;
      });
    }
    const before = await output.boundingBox();
    await transform('translate(60px,40px) scale(.8)', 85, 60, 570);
    await expect.poll(() => output.boundingBox()).not.toEqual(before);
    expect(await inside('.pv-output')).toBe(true);
    state.setup.defaultId = 'local';
    state.setup.targets.unshift({ id: 'local', type: 'web', name: 'Local', command: 'npm run dev' });
    state.setup.targets.push(env); await push();
    const choose = page.getByRole('button', { name: 'Run…', exact: true });
    expect(await choose.getAttribute('title')).toBe('Run…');
    expect(await choose.textContent()).toBe('');
    await choose.click();
    const option = page.getByRole('menuitem', { name: /Staging.*Open http/ });
    await option.waitFor();
    const surface = page.locator('.run-menu');
    const box = await surface.boundingBox();
    expect(box!.width).toBeCloseTo(328, 0);
    const trigger = (await page.locator('.run-trigger').boundingBox())!;
    expect(box!.y).toBeCloseTo(trigger.y + trigger.height + 6, 0);
    await page.keyboard.press('ArrowDown');
    const focused = menu.locator('button:focus-visible');
    expect(await focused.innerText()).toContain('Check');
    const fill = await focused.evaluate(el => getComputedStyle(el).backgroundColor);
    expect(fill).not.toBe('rgba(0, 0, 0, 0)');
    expect(await focused.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
    await option.hover();
    const hover = await option.evaluate(el => getComputedStyle(el).backgroundColor);
    expect(hover).not.toBe(fill);
    expect(hover).not.toBe('rgba(0, 0, 0, 0)');
    await page.emulateMedia({ forcedColors: 'active' });
    expect(await focused.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
    await page.emulateMedia({ forcedColors: 'none' });
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    expect(await choose.evaluate(el => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Enter');
    await menu.waitFor();
    await transform('translate(0,0) scale(.6)', 12, 920, 290);
    await expect.poll(async () => {
      const bounds = await surface.boundingBox(), anchor = await page.locator('.run-trigger').boundingBox();
      return !!bounds && !!anchor && bounds.x >= 7 && bounds.width === box!.width
        && Math.abs(bounds.y + bounds.height + 6 - anchor.y) <= 1;
    }).toBe(true);
    await transform('translate(60px,40px) scale(.8)', 85, 60, 570);
    expect(calls).toEqual(['start one', 'stop one']);
    await option.click();
    await page.locator('.project-run .pv-frame').waitFor();
    for (const [pan, x, y, width] of [['translate(20px,15px) scale(1)', 24, 32, 430], ['translate(45px,30px) scale(.6)', 90, 70, 600]] as const) {
      await transform(pan, x, y, width);
      await expect.poll(() => inside('.project-run .pv-frame')).toBe(true);
    }
    expect(calls).toEqual(['start one', 'stop one', 'start two', 'preview']);
    // Both the available space and the actual project name decide whether the tools fit.
    const projectName = 'A very long project name for the local development environment';
    const inline = () => page.locator('.run-device-head').evaluate(el => {
      const title = el.querySelector('.run-preview-identity strong')!.getBoundingClientRect();
      const settings = el.querySelector('.run-device-settings')!.getBoundingClientRect();
      const actions = el.querySelector('.run-page-actions')!.getBoundingClientRect();
      return title.top >= settings.top && title.bottom <= settings.bottom && settings.top === actions.top;
    });
    await expect.poll(inline).toBe(true);
    await transform('scale(1)', 24, 32, 600, projectName);
    await expect.poll(inline).toBe(false);
    await transform('scale(1)', 24, 32, 600);
    await expect.poll(inline).toBe(true);
    await transform('scale(1)', 24, 32, 430);
    await expect.poll(inline).toBe(false);
    expect(await choose.locator('circle').count()).toBe(0);
    state.results.push({ target: terminal, instance: 'background-process', status: 'running' });
    await push();
    await choose.locator('circle').waitFor();
    const local = state.setup.targets[0]!;
    state.selected = local.id;
    const owned = { ...local, type: 'web', device: 'phone', command: 'npm run local -- ' + 'long-argument'.repeat(18),
      name: 'Local development environment with a long target name', cwd: 'app', url: preview.url! } as const;
    state.setup.targets[0] = owned;
    state.results = [{ target: owned, instance: 'owned', status: 'running', url: owned.url }];
    preview.loading = true;
    await push();
    const result = page.getByRole('region', { name: owned.name + ' result' });
    await result.getByText('Opening page…').waitFor();
    await result.getByText('Running', { exact: true }).waitFor();
    await transform('scale(1)', 24, 32, 240, projectName);
    const title = result.locator('.run-preview-identity strong');
    await expect.poll(() => title.innerText()).toBe(projectName);
    expect(await title.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    const head = result.locator('.run-device-head');
    expect(await head.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    preview.loading = false;
    preview.error = 'ERR_TIMED_OUT';
    await page.evaluate(s => (window as unknown as { updatePreview(s: PreviewState): void }).updatePreview(s), preview);
    await result.getByRole('button', { name: 'Retry preview' }).click();
    expect(calls.at(-1)).toBe('reload');
    await result.getByRole('button', { name: 'Retry preview' }).waitFor({ state: 'detached' });
    const details = page.getByRole('button', { name: 'Run details and actions' });
    const actions = page.getByRole('menu', { name: 'Run details and actions' });
    await details.press('ArrowDown');
    await actions.getByText(owned.command, { exact: true }).waitFor();
    await actions.getByText(owned.name, { exact: true }).waitFor();
    await actions.getByRole('menuitem', { name: 'Restart' }).click();
    expect(calls).toContain('restart local');
    await details.click();
    await actions.getByRole('menuitem', { name: 'Output' }).click();
    await output.waitFor();
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await details.click();
    await actions.getByRole('menuitem', { name: 'Stop', exact: true }).press('Enter');
    expect(calls.at(-1)).toBe('stop local');
    await transform('scale(1)', 24, 32, 430);
    state.results = [{ target: local, instance: 'fixture-conflict', status: 'conflict', canChangePort: true,
      listener: { sameProject: false, port: 4321, name: 'node', pid: 42, cwd: '/other-project' } }];
    await push();
    await page.getByText('Port 4321 is in use by node (42)').waitFor();
    expect(await page.locator('.project-run .pv-frame').count()).toBe(0);
    expect(await page.getByRole('button', { name: /^(Stop|Restart)$/ }).count()).toBe(0);
    await page.getByText('Show details').click();
    await page.getByText('Working directory · /other-project').waitFor();
    await page.getByRole('button', { name: 'Open anyway' }).waitFor();
    await page.getByRole('button', { name: 'Run on another port' }).click();
    expect(calls.at(-1)).toBe('anotherPort local');
    state.setup = { targets: [], revision: '', text: '{oops', error: 'Invalid JSON' }; await push();
    await choose.click();
    await page.getByText('Invalid JSON', { exact: true }).waitFor();
    await menu.getByRole('menuitem', { name: 'Edit run setup…' }).click();
    expect(await page.getByRole('textbox', { name: 'Run configuration JSON' }).inputValue()).toBe('{oops');
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 30000);
