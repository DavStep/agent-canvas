// The widget gallery (gallery.tsx) in real Chromium: every fixture draws in the chat at two widths and
// on the stage without a console error and without anything wider than its shell; with Reduce Motion
// a replayed arrival shows the final figures at once; "Change values" ends on the new figures.
import { build } from 'esbuild';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import type { Block } from '../../../shared/widgets/schema.ts';
import { FIXTURE_WIDGETS } from './fixtures.ts';
import { vary } from './galleryData.ts';

const src = path.resolve(import.meta.dirname, '..');
const CSS = ['theme.css', 'app.css', 'voice/voice.css', 'widgets/widgets.css', 'micro/micro.css', 'motion.css', 'widgets/gallery.css'];
let browser: Browser;
let bundle = '';

beforeAll(async () => {
  if (!testBrowserReady()) return;
  const out = await build({
    entryPoints: [path.join(src, 'widgets/gallery.tsx')], bundle: true, write: false, format: 'esm', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty', '.woff2': 'empty', '.woff': 'empty' },
  });
  bundle = out.outputFiles[0]!.text;
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  browser = await chromium.launch(chromiumLaunchOptions(executable!));
});
afterAll(async () => { await browser?.close(); });

async function open({ reduce = false, only = '' } = {}): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('http://widgets.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><div id="root"></div></body>' }));
  await page.goto(`http://widgets.test/${only ? `?only=${only}` : ''}`);
  for (const file of CSS) await page.addStyleTag({ path: path.join(src, file) });
  await page.addScriptTag({ type: 'module', content: bundle });
  await page.locator('[data-fixture]').first().waitFor();
  return { page, errors };
}

const stats = (page: Page) => page.locator('[data-fixture="stats"] [data-col="chat-640"] .wk-metric').allTextContents();
const expectedStats = (round: number) => (vary(FIXTURE_WIDGETS.find((f) => f.key === 'stats')!.widget.blocks[0] as Block, round) as Extract<Block, { type: 'stats' }>).items.map((i) => i.value);

it.skipIf(!testBrowserReady())('draws every fixture at every width without an error or anything wider than its shell', async () => {
  const { page, errors } = await open();
  try {
    expect(await page.locator('[data-fixture]').count()).toBe(FIXTURE_WIDGETS.length);
    expect(await page.locator('[data-testid="agui-widget"]').count()).toBe(FIXTURE_WIDGETS.length * 3);
    await page.waitForTimeout(1500);
    const wide = await page.evaluate(() => {
      const bad: string[] = [];
      for (const shell of document.querySelectorAll<HTMLElement>('.wk-shell')) {
        const box = (shell.closest('.wg-col') as HTMLElement).getBoundingClientRect();
        for (const el of shell.querySelectorAll<HTMLElement>('*')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.right <= box.right + 1) continue;
          let clipped = false;
          for (let p = el.parentElement; p && p !== shell; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { clipped = true; break; }
          if (!clipped) bad.push(`${shell.closest('[data-fixture]')!.getAttribute('data-fixture')}/${shell.closest('[data-col]')!.getAttribute('data-col')}: ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''} ${Math.round(r.right - box.right)}px`);
        }
      }
      return bad;
    });
    expect(wide).toEqual([]);
    // A figure stays inside its own column; chart labels stay inside the chart and apart.
    const spill = await page.evaluate(() => {
      const bad: string[] = [];
      const where = (el: Element) => `${el.closest('[data-fixture]')!.getAttribute('data-fixture')}/${el.closest('[data-col]')!.getAttribute('data-col')}`;
      for (const m of document.querySelectorAll('.wk-metric')) {
        const r = m.getBoundingClientRect(); const c = m.closest('.wk-stat')!.getBoundingClientRect();
        if (r.right > c.right + 1) bad.push(`${where(m)}: metric ${Math.round(r.right - c.right)}px past its column`);
      }
      for (const fig of document.querySelectorAll('.wk-chart')) {
        const f = fig.getBoundingClientRect();
        const ticks = [...fig.querySelectorAll('.wk-tick')].map((t) => t.getBoundingClientRect());
        ticks.forEach((t, i) => {
          if (t.left < f.left - 1 || t.right > f.right + 1) bad.push(`${where(fig)}: tick ${i} outside the chart`);
          if (i && t.left < ticks[i - 1]!.right) bad.push(`${where(fig)}: ticks ${i - 1} and ${i} overlap`);
        });
      }
      return bad;
    });
    expect(spill).toEqual([]);
    // Figures side by side fill their rows evenly: never 3 + 1.
    const uneven = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.wk-stats')].flatMap((dl) => {
      const rows = new Map<number, number>();
      for (const c of dl.children) { const top = Math.round((c as HTMLElement).offsetTop); rows.set(top, (rows.get(top) ?? 0) + 1); }
      const n = [...rows.values()];
      return Math.max(...n) - Math.min(...n) > 1 ? [`${dl.closest('[data-fixture]')!.getAttribute('data-fixture')}/${dl.closest('[data-col]')!.getAttribute('data-col')}: ${n.join('+')}`] : [];
    }));
    expect(uneven).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

it.skipIf(!testBrowserReady())('with Reduce Motion a replayed arrival shows the final figures and geometry at once', async () => {
  const { page, errors } = await open({ reduce: true, only: 'stats' });
  try {
    await page.getByRole('button', { name: 'Replay arrival' }).click();
    expect(await stats(page)).toEqual(expectedStats(0));
    const running = await page.evaluate(() => [...document.querySelectorAll('.wk-shell')].flatMap((s) => s.getAnimations({ subtree: true })).length);
    expect(running).toBe(0);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

it.skipIf(!testBrowserReady())('a replayed arrival counts up and lands on the exact figures', async () => {
  const { page } = await open({ only: 'stats' });
  try {
    await page.getByRole('button', { name: 'Replay arrival' }).click();
    expect(await page.locator('[data-col="chat-640"] .wk-shell[data-arrive]').count()).toBe(1);
    await page.waitForTimeout(1200);
    expect(await stats(page)).toEqual(expectedStats(0));
  } finally { await page.close(); }
});

it.skipIf(!testBrowserReady())('Change values moves the figures to their new values and flashes them', async () => {
  const { page, errors } = await open({ only: 'stats' });
  try {
    await page.getByRole('button', { name: 'Change values' }).click();
    expect(await page.locator('[data-col="chat-640"] .wk-metric[data-changed]').count()).toBeGreaterThan(0);
    await page.waitForTimeout(1200);
    expect(await stats(page)).toEqual(expectedStats(1));
    expect(expectedStats(1)).not.toEqual(expectedStats(0));
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});
