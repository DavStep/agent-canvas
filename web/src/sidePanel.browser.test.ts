// The shared side panel (sidePanel.css) on the real page: the explorer, its file and the activity
// log take the chat dock's glass and corners, and its slide: in from the left, turned round mid-way
// by a second press, out the way they came, and only a fade with Reduce Motion.
import { build } from 'esbuild';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { expect, it } from 'vitest';
import { demoSnapshot } from '../../server/demo.ts';
import { chromiumLaunchOptions } from '../../server/browser/driver.ts';
import { BrowserInstaller } from '../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../server/browser/testBrowser.ts';
import type { CanvasBridge } from '../../shared/bridge.ts';

const CSS = ['theme.css', 'app.css', 'chat/chat.css', 'overlays.css', 'agent/agent.css', 'explorer/explorer.css',
  'components/boardShell.css', 'components/dropdown.css', 'sidePanel.css', 'motion.css'];

async function open(page: Page) {
  const src = path.resolve(import.meta.dirname);
  const bundle = await build({
    stdin: { contents: "import {createRoot} from 'react-dom/client'; import {App} from './App.tsx'; createRoot(document.body).render(<App/>);", loader: 'tsx', resolveDir: src },
    bundle: true, write: false, format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty' },
  });
  await page.route('http://canvas.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('http://canvas.test/');
  const snapshot = demoSnapshot(Date.now());
  const dashboard = snapshot.layout.zones.find(zone => zone.name === 'garden-dashboard')!;
  dashboard.icon = 'layers';
  dashboard.color = '#25c7ae';
  snapshot.activityLog = [{ sessionId: snapshot.sessions[0]!.id, name: 'First', folder: 'garden-sim', kind: 'reply', at: 1, sourceAt: 1 }];
  await page.evaluate((snap) => {
    const bridge: Partial<CanvasBridge> = {
      onSnapshot(cb) { cb(snap); return () => {}; },
      agentInfo: async () => ({ connection: 'claude-login', available: true, reason: null }),
      permissions: async () => ({ notifications: 'on' }),
      accounts: async () => { throw new Error('Fixture offline'); },
      listFiles: async () => ({ truncated: false, entries: [{ name: 'package.json', kind: 'file', size: 20, ignored: false }] }),
      previewFile: async () => ({ kind: 'json', size: 20, text: '{ "name": "garden" }' }),
      canOpenInEditor: async () => false,
      onPreviewZoom: () => () => {}, onAccountsChanged: () => () => {}, onOpenSession: () => () => {},
    };
    // Anything else the board asks for: a subscription that never fires, or an empty answer.
    window.canvas = new Proxy(bridge, {
      get: (t, k: string) => k in t ? t[k as keyof typeof t] : k.startsWith('on') ? () => () => {} : async () => undefined,
    }) as CanvasBridge;
  }, snapshot);
  for (const file of CSS) await page.addStyleTag({ path: path.join(src, file) });
  await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
  await page.locator('.zone-files').first().waitFor({ state: 'attached' });
}

it.skipIf(!testBrowserReady())('keeps all four shell regions in sync when the explorer folds the Sessions drawer', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
    await open(page);
    const regions = page.locator('.board-shell > :is(.board-navigation, .canvas-area, .board-view-tools, .board-overview)');
    const check = async (visible: boolean) => {
      await page.locator(`.board-navigation[data-sessions-visible="${visible}"]`).waitFor({ state: 'attached' });
      const values = await regions.evaluateAll(els => els.map(el => {
        const style = getComputedStyle(el);
        return [style.getPropertyValue('--sessions-open').trim(), style.getPropertyValue('--drawer-time').trim()];
      }));
      expect(values).toEqual(Array(4).fill(visible ? ['1', '320ms'] : ['0', '220ms']));
    };
    await check(true);
    await page.locator('.zone-files').first().evaluate(el => (el as HTMLElement).click());
    await check(false);
    await page.keyboard.press('Escape');
    await check(true);
  } finally { await browser.close(); }
}, 30_000);

/** Opens a panel with `press`, samples it a third of the way in, presses again (it turns round),
    presses once more (it comes back, the same element), and samples it at rest. */
async function slide({ selector, press }: { selector: string; press: string }) {
  {
    const paint = () => new Promise(requestAnimationFrame);
    const button = document.querySelector<HTMLElement>(press)!;
    button.click();
    await paint();
    const panel = document.querySelector<HTMLElement>(selector)!;
    const style = () => getComputedStyle(panel);
    const sample = () => ({ x: panel.getBoundingClientRect().left, width: panel.offsetWidth, opacity: Number(style().opacity) });
    const props = style().transitionProperty;
    for (const a of panel.getAnimations()) a.currentTime = Number(a.effect!.getTiming().duration) * .35;
    const opening = sample();
    button.click();
    await Promise.resolve();
    const closing = sample();
    const leaving = panel.matches('.is-closing, :not(:popover-open)');
    button.click();
    await Promise.resolve();
    const same = panel === document.querySelector(selector) && !panel.matches('.is-closing');
    await Promise.allSettled(panel.getAnimations().map(a => a.finished));
    return { opening, closing, settled: sample(), same, leaving, props };
  }
}

it.skipIf(!testBrowserReady())('side panels share the chat dock\'s glass and slide in from their side, reversible, a fade under Reduce Motion', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await open(page);

    for (const reduced of [false, true]) {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      for (const [selector, press] of [['aside.explorer', '.zone-files'], ['#activity-log', '.log-button']] as const) {
        const s = await page.evaluate(slide, { selector, press });
        expect(s.same && s.leaving, selector).toBe(true);
        expect(s.opening.width, selector).toBe(s.settled.width);
        expect(s.opening.opacity, selector).toBeGreaterThan(0);
        expect(s.opening.opacity, selector).toBeLessThan(1);
        expect(Math.abs(s.closing.x - s.opening.x), selector).toBeLessThan(2);
        expect(s.settled.opacity, selector).toBe(1);
        if (reduced) {
          expect(s.props, selector).toBe('opacity');
          expect(s.opening.x, selector).toBe(s.settled.x);
        } else {
          expect(s.props, selector).toContain('transform');
          // From the left: still short of its place a third of the way in.
          expect(s.opening.x, selector).toBeLessThan(s.settled.x - 5);
        }
        // Closed for good, it leaves the page (the explorer) or the top layer (the log).
        await page.evaluate(p => document.querySelector<HTMLElement>(p)!.click(), press);
        if (selector === '#activity-log') await expect.poll(() => page.locator(selector).evaluate(el => el.matches(':popover-open'))).toBe(false);
        else await page.locator(selector).waitFor({ state: 'detached' });
      }
    }

    // The shell: the chat's corners and glass, the file on an opaque face inside it, the board
    // left where it was, and the globe stepping past the panels.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const before = await page.locator('.zone').first().boundingBox();
    await page.locator('.zone-files').first().click();
    await page.getByText('package.json').click();
    await page.locator('.ex-viewer').waitFor();
    await expect.poll(() => page.locator('.ex-viewer').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    const shell = await page.evaluate(() => {
      const ex = document.querySelector<HTMLElement>('aside.explorer')!, viewer = document.querySelector<HTMLElement>('.ex-viewer')!;
      const css = getComputedStyle(ex), body = getComputedStyle(viewer.querySelector('.ex-pv-body')!);
      const globe = document.querySelector('.agent-travel')!.getBoundingClientRect();
      return { radius: css.borderTopLeftRadius, blur: css.backdropFilter, top: ex.getBoundingClientRect().top,
        exRight: ex.getBoundingClientRect().right, viewerLeft: viewer.getBoundingClientRect().left, viewerRight: viewer.getBoundingClientRect().right,
        solid: body.backgroundColor, globe: globe.left };
    });
    expect(shell.radius).toBe('14px');
    expect(shell.blur).toContain('blur');
    expect(shell.top).toBe(8);
    expect(shell.viewerLeft - shell.exRight).toBeGreaterThanOrEqual(8);
    expect(shell.solid).toMatch(/^rgb\(/);
    expect(shell.globe).toBeGreaterThan(shell.viewerRight);
    expect(await page.locator('.zone').first().boundingBox()).toEqual(before);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    expect(await page.locator('aside.explorer').evaluate(el => getComputedStyle(el).backdropFilter)).toBe('none');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30_000);

it.skipIf(!testBrowserReady())('board cards and zones are stroke-free with glass or solid fills and outlined in contrast modes', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage();
    await open(page);
    const emulation = await page.context().newCDPSession(page);
    for (const mode of ['glass', 'solid', 'reduce', 'contrast', 'forced']) {
      await emulation.send('Emulation.setEmulatedMedia', { features: [
        { name: 'forced-colors', value: mode === 'forced' ? 'active' : 'none' },
        { name: 'prefers-contrast', value: mode === 'contrast' ? 'more' : 'no-preference' },
        { name: 'prefers-reduced-transparency', value: mode === 'reduce' ? 'reduce' : 'no-preference' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ] });
      const surfaces = await page.evaluate(mode => {
        for (const root of [document.documentElement, document.querySelector('.app')!]) {
          root.toggleAttribute('data-glass-zones', mode !== 'solid');
        }
        function surface(selector: string) {
          const css = getComputedStyle(document.querySelector(selector)!);
          return { color: css.backgroundColor, image: css.backgroundImage, shadow: css.boxShadow, radius: css.borderRadius,
            border: css.borderTop, rim: css.borderImageSource };
        }
        const panel = document.createElement('aside');
        panel.className = 'side-panel';
        document.body.append(panel);
        const panelColor = getComputedStyle(panel).backgroundColor;
        panel.remove();
        const zone = getComputedStyle(document.querySelector('.zone')!, '::after');
        return { panelColor, card: surface('.card.is-working'), orchestrator: surface('.orchestrator-card'),
          zone: { rim: zone.borderImageSource, outline: zone.outlineStyle, shadow: zone.boxShadow },
          reduced: matchMedia('(prefers-reduced-transparency: reduce)').matches, forced: matchMedia('(forced-colors: active)').matches };
      }, mode);
      expect(surfaces.reduced).toBe(mode === 'reduce');
      expect(surfaces.forced).toBe(mode === 'forced');
      expect(surfaces.orchestrator, mode).toEqual({ ...surfaces.card, color: surfaces.panelColor, image: 'none',
        rim: 'none' });
      const contrast = mode === 'forced' || mode === 'contrast';
      expect(surfaces.card.shadow).not.toContain('inset');
      expect(surfaces.card.rim).toBe('none');
      expect(surfaces.card.border.startsWith('1px solid')).toBe(true);
      expect(surfaces.card.border.includes('rgba(0, 0, 0, 0)')).toBe(!contrast);
      expect(surfaces.zone.rim).toBe('none');
      expect(surfaces.zone.shadow).not.toContain('inset');
      expect(surfaces.zone.outline).toBe(contrast ? 'solid' : 'none');
      if (mode !== 'glass' && mode !== 'contrast') {
        expect(surfaces.card.image).toBe('none');
        expect(surfaces.card.color).toMatch(/^rgb\(/);
      }
    }
  } finally { await browser.close(); }
});

it.skipIf(!testBrowserReady())('what floats over the board (side panels, menus, popovers) has no outline, and a visible edge in Reduce Transparency, Increase Contrast and forced colors', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage();
    await open(page);
    const src = path.resolve(import.meta.dirname);
    for (const file of ['projectRun/projectRun.css', 'components/update.css', 'widgets/widgets.css', 'notes/notes.css', 'agent/requestGlobes.css']) {
      await page.addStyleTag({ path: path.join(src, file) });
    }
    const emulation = await page.context().newCDPSession(page);
    const overlays = ['side-panel', 'side-panel is-right chat-screen is-panel', 'menu', 'dropdown-menu cs-menu', 'dropdown-menu run-menu', 'dropdown-menu board-more-menu', 'quota-pop', 'up-pop', 'request-caption', 'wk-tip', 'undo-toast', 'dropdown-menu'];
    for (const mode of ['glass', 'solid', 'reduce', 'contrast', 'forced']) {
      await emulation.send('Emulation.setEmulatedMedia', { features: [
        { name: 'forced-colors', value: mode === 'forced' ? 'active' : 'none' },
        { name: 'prefers-contrast', value: mode === 'contrast' ? 'more' : 'no-preference' },
        { name: 'prefers-reduced-transparency', value: mode === 'reduce' ? 'reduce' : 'no-preference' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ] });
      const edges = await page.evaluate(({ mode, overlays }) => {
        for (const root of [document.documentElement, document.querySelector('.app')!]) root.toggleAttribute('data-glass-zones', mode !== 'solid');
        return overlays.map(className => {
          const el = document.createElement('div');
          el.className = className;
          if (className.includes('dropdown-menu')) el.setAttribute('popover', 'auto');
          el.style.display = 'block';
          document.body.append(el);
          const css = getComputedStyle(el);
          const edge = { className, width: css.borderTopWidth, color: css.borderTopColor, style: css.borderTopStyle, rim: css.borderImageSource, shadow: css.boxShadow };
          el.remove();
          return edge;
        });
      }, { mode, overlays });
      for (const e of edges) {
        expect(e.rim, `${mode} ${e.className}`).toBe('none');
        expect(e.shadow, `${mode} ${e.className}`).not.toContain('inset');
        expect([e.width, e.style], `${mode} ${e.className}`).toEqual(['1px', 'solid']);
        const none = e.color === 'rgba(0, 0, 0, 0)';
        expect(none, `${mode} ${e.className}: ${e.color}`).toBe(mode === 'glass' || mode === 'solid');
      }
    }
  } finally { await browser.close(); }
});

it.skipIf(!testBrowserReady())('the collapsed board breadcrumb clears the window controls and follows the rail in fullscreen', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, reducedMotion: 'reduce' });
    await open(page);
    await page.evaluate(() => document.documentElement.classList.add('desktop'));
    const board = page.getByRole('button', { name: 'Show all zones' });
    const tab = page.locator('.board-window-drag');
    const gapAfter = async (edge: typeof tab) => {
      const box = (await edge.boundingBox())!;
      return (await board.boundingBox())!.x - (box.x + box.width);
    };
    const normalGap = await gapAfter(tab);
    expect(normalGap).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Toggle Sessions sidebar' }).click();
    // The preload adjusts native-button space when the renderer zoom changes.
    await page.evaluate(() => document.documentElement.style.setProperty('--window-button-space', '110px'));
    expect(await gapAfter(tab)).toBeCloseTo(normalGap);
    await board.click({ trial: true });
    await page.evaluate(() => document.documentElement.setAttribute('data-window-fullscreen', ''));
    expect(await gapAfter(page.locator('.board-navigation'))).toBeCloseTo(normalGap);
  } finally { await browser.close(); }
});

it.skipIf(!testBrowserReady())('the rail filters and restores focus, with its popup inside the window at either edge', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await open(page);
    const trigger = page.getByRole('combobox', { name: 'Filter by zone' });
    const list = page.getByRole('listbox', { name: 'Filter by zone' });
    const search = page.getByRole('searchbox', { name: 'Filter zones…' });
    const crumb = page.getByRole('combobox', { name: 'Board zone' });
    const labelStyle = (el: Element) => [getComputedStyle(el).color, getComputedStyle(el).fontWeight];
    expect(await crumb.locator('.dropdown-value').evaluate(labelStyle)).toEqual(['rgb(241, 241, 241)', '700']);
    await crumb.locator('path[stroke-dasharray]').waitFor();
    await trigger.press('ArrowDown');
    await search.waitFor();
    expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
    await search.fill('missing-zone');
    await page.getByText('No matches', { exact: true }).waitFor();
    expect(await list.getByRole('option').count()).toBe(0);
    await search.fill('garden-dashboard');
    await search.press('Enter');
    await list.waitFor({ state: 'hidden' });
    expect(await trigger.innerText()).toBe('garden-dashboard');
    for (const picker of [trigger, crumb]) {
      expect(await picker.locator('.zone-mark').getAttribute('data-icon')).toBe('layers');
      expect(await picker.locator('.dropdown-value').evaluate(labelStyle)).toEqual(['rgb(37, 199, 174)', '700']);
    }
    expect(await trigger.evaluate(el => el === document.activeElement)).toBe(true);
    await trigger.press('Enter');
    await search.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Home');
    expect(await list.locator(':focus').innerText()).toMatch(/^All zones/);
    await page.keyboard.type('garden-d');
    expect(await list.locator(':focus').innerText()).toMatch(/^garden-dashboard/);
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'hidden' });
    await trigger.evaluate(el => Object.assign((el as HTMLElement).style, { position: 'fixed', right: '8px', bottom: '8px', width: '115px' }));
    await trigger.press('Enter');
    await search.waitFor();
    const bounds = (await page.locator('.dropdown-menu:popover-open').boundingBox())!;
    const anchor = (await trigger.boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(1440 - 7);
    expect(bounds.y).toBeGreaterThanOrEqual(7);
    expect(bounds.y + bounds.height).toBeCloseTo(anchor.y - 6, 0);
  } finally { await browser.close(); }
});

it.skipIf(!testBrowserReady())('keeps cards outside the focused grid through Tidy, Fit and a trip to the overview', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3500);
    await page.addInitScript(() => {
      localStorage.setItem('agent-canvas:board-previews', JSON.stringify([{
        session: 'demo-dbviz', zone: 'folder:garden-dashboard', tab: 'live', title: 'Dashboard',
        address: null, width: 340, height: 320, col: 0, top: 0,
      }]));
    });
    await open(page);
    const focus = async () => {
      await page.getByRole('combobox', { name: 'Filter by zone' }).press('ArrowDown');
      const search = page.getByRole('searchbox', { name: 'Filter zones…' });
      await search.fill('garden-dashboard');
      await search.press('Enter');
      await page.locator('.zone.is-bare').waitFor();
    };
    await focus();
    const grid = page.locator('.zone.is-bare > .cards');
    const card = page.locator('[data-card-id="demo-dbviz"]');
    const drag = async (x: number, y: number, item = card) => {
      const b = (await item.boundingBox())!;
      const g = (await grid.boundingBox())!;
      const k = g.width / await grid.evaluate(el => (el as HTMLElement).offsetWidth);
      await page.mouse.move(b.x + 24 * k, b.y + 18 * k);
      await page.mouse.down();
      await page.mouse.move(g.x + (x + 24) * k, g.y + (y + 18) * k, { steps: 8 });
      await page.mouse.up();
    };
    const position = () => card.evaluate(el => [(el as HTMLElement).offsetLeft, (el as HTMLElement).offsetTop]);
    await drag(-284, -64);
    await expect.poll(position).toEqual([-284, -64]);
    await page.getByRole('button', { name: 'Tidy garden-dashboard' }).click();
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    expect(await position()).toEqual([-284, -64]);
    expect((await card.boundingBox())!.x).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Show all zones' }).click();
    await expect.poll(async () => (await position())[0]).toBeGreaterThanOrEqual(0);
    await focus();
    await expect.poll(position).toEqual([-284, -64]);
    await drag(40, 35);
    await expect.poll(async () => (await position())[0]).toBeGreaterThanOrEqual(0);
    expect(await grid.getAttribute('data-fit-left')).toBeNull();
    const orchestrator = grid.locator('.orchestrator-card');
    await drag(-280, 0, orchestrator);
    await expect.poll(() => orchestrator.evaluate(el => (el as HTMLElement).offsetLeft)).toBe(-280);
    const preview = grid.locator('.board-preview');
    await drag(-280, 200, preview);
    await page.getByRole('button', { name: 'Tidy garden-dashboard' }).click();
    expect(await preview.evaluate(el => el.closest<HTMLElement>('.board-item-tile')?.dataset.left)).toBe('-280');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-canvas:board-previews')!)[0]))
      .toMatchObject({ left: -280, top: 200, outside: true });
  } finally { await browser.close(); }
}, 20000);
