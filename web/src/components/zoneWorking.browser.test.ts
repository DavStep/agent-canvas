import { build } from 'esbuild';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

// The lower zones come first in the document, so the upper ones are drawn after them.
const fixture = `
import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import { Canvas, zonesWithCards } from './components/Canvas.tsx';
import { ZonePicker } from './components/ZonePicker.tsx';
import { ZoneFocus, useZoneFocus } from './canvas/zoneFocus.ts';
import { usePanZoom } from './canvas/usePanZoom.ts';
import { zoneActivity } from './canvas/zoneActivity.ts';
import { session } from './testSession.ts';
import './theme.css';
import './app.css';
import './components/boardShell.css';
import './micro/micro.css';
import './motion.css';
const zones = ['Lower', 'Middle with a deliberately long project name to wrap', 'Upper'].map((name, i) =>
  ({ id: 'folder:' + i, name, kind: 'folder', folder: String(i), path: '/work/' + i, x: 0, y: (2 - i) * 400, hueIndex: i, size: { width: 520, minHeight: 368 } }));
const layout = { version: 1, zones, assignments: {} };
const cards = zones.flatMap((z, i) => Array.from({ length: 2 }, (_, j) => session({ id: i + '-' + j, folder: z.folder, cwd: z.path, state: i < 2 || j ? 'working' : 'idle' })));
const groups = zonesWithCards(cards, layout), activity = zoneActivity(cards, layout), noop = async () => {};
function Fixture() {
  const scope = useZoneFocus(groups, true, noop, activity), ws = useRef(null), view = usePanZoom(ws);
  const [request, ask] = useState(null);
  window.view = view;
  window.fit = () => ask({ kind: 'fit' });
  return <ZoneFocus.Provider value={scope}><main className="workspace" ref={ws} style={{ position: 'fixed', inset: 0 }}>
    <Canvas groups={groups} sessions={cards} layout={layout} runs={[]} view={view} now={5000} selectedId={null} onSelect={noop} request={request} onRequestDone={() => ask(null)} onLayoutOp={noop} />
  </main><div style={{ position: 'fixed', right: 330, top: 0 }}><ZonePicker sessions={cards} /></div></ZoneFocus.Provider>;
}
createRoot(document.querySelector('.app')).render(<Fixture />);
`;

it.skipIf(!testBrowserReady())('keeps each working tab readable and uncovered at every zoom, and the picker’s counts in line', async () => {
  const bundle = await build({
    stdin: { contents: fixture, loader: 'tsx', resolveDir: path.resolve(import.meta.dirname, '..') },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.woff2': 'dataurl' },
  });
  const out = (type: string) => bundle.outputFiles.find(f => f.path.endsWith(type))!.text;
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  if (!executable) throw new Error('Test browser is missing');
  const browser = await chromium.launch(chromiumLaunchOptions(executable));
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1400 }, reducedMotion: 'reduce' });
    await page.route('http://canvas.test/**', r => r.fulfill(r.request().url().endsWith('.js') ? { body: out('.js'), contentType: 'text/javascript' }
      : r.request().url().endsWith('.css') ? { body: out('.css'), contentType: 'text/css' }
        : { contentType: 'text/html', body: '<!doctype html><html class="desktop"><link rel="stylesheet" href="a.css"><style>.zone-working{pointer-events:auto!important}</style><div class="app"></div><script type="module" src="a.js"></script></html>' }));
    await page.goto('http://canvas.test/');
    await page.locator('.zone-working').nth(2).waitFor();
    for (const k of [0.3, 0.44, 0.45, 0.62, 0.85, 1]) {
      const tabs = await page.evaluate(async k => {
        (window as unknown as { view: { glideTo(t: object): void } }).view.glideTo({ x: 40, y: 80, k });
        await new Promise(r => setTimeout(r, 60));
        const things = [...document.querySelectorAll('.zone .card, .zone-label .name, .zone-label .n, .zone-label button')].map(el => el.getBoundingClientRect());
        return [...document.querySelectorAll('.zone-working')].map(el => {
          const r = el.getBoundingClientRect();
          return { digits: 13 * r.height / 20,
            onTop: [.1, .5, .9].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * y))),
            covers: things.some(t => t.left < r.right && t.right > r.left && t.top < r.bottom - .5 && t.bottom > r.top + .5) };
        });
      }, k);
      expect(tabs).toHaveLength(3);
      for (const tab of tabs) {
        expect(tab.digits).toBeGreaterThan(10.9);
        expect(tab).toMatchObject({ onTop: true, covers: false });
      }
    }
    // Fit leaves the highest tab below the top bar (its pills end 42px down) at each size of the tab.
    for (const height of [1400, 1000, 760, 500]) {
      await page.setViewportSize({ width: 1200, height });
      const top = await page.evaluate(async () => {
        (window as unknown as { fit(): void }).fit();
        await new Promise(r => setTimeout(r, 120));
        return Math.min(...[...document.querySelectorAll('.zone-working')].map(el => el.getBoundingClientRect().top));
      });
      expect(top, `window ${height}px high`).toBeGreaterThanOrEqual(42);
    }
    await page.setViewportSize({ width: 1200, height: 1400 });
    await page.locator('button.board-zone-picker').click();
    const rows = page.locator('.dropdown-menu:popover-open .dropdown-option');
    expect(await rows.evaluateAll(all => all.map(row => row.getAttribute('aria-label')))).toEqual(['All zones, 5 working, 6 sessions',
      'Lower, 2 working, 2 sessions', 'Middle with a deliberately long project name to wrap, 2 working, 2 sessions', 'Upper, 1 working, 2 sessions']);
    for (const column of ['.option-working', 'small']) {
      expect(new Set(await rows.locator(column).evaluateAll(all => all.map(el => Math.round(el.getBoundingClientRect().right)))).size).toBe(1);
    }
    expect(await rows.evaluateAll(all => all.every(row => row.scrollWidth <= row.clientWidth))).toBe(true);
  } finally { await browser.close(); }
}, 60_000);
