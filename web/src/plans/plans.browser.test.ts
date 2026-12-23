// Board plans in real Chromium (preview.tsx, invented data): the orchestrator's card shows its plan
// compact with the work in view, the chat shows each step's status in words, a step opens its chat
// without opening the card, a status change pops its glyph once, Reduce Motion leaves nothing
// moving, and nothing spills out of the card or the chat column. PLAN_SHOTS=<folder> also saves
// screenshots there (never into the repository).
import { COLUMN_W, COLUMN_GAP } from '../../../shared/cardSlots.ts';
import { build } from 'esbuild';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const src = path.resolve(import.meta.dirname, '..');
const CSS = ['theme.css', 'app.css', 'chat/chat.css', 'agent/agent.css', 'micro/micro.css', 'plans/plans.css', 'motion.css'];
const SHOTS = process.env.PLAN_SHOTS;
let browser: Browser;
let bundle = '';

beforeAll(async () => {
  if (!testBrowserReady()) return;
  const out = await build({
    entryPoints: [path.join(src, 'plans/preview.tsx')], bundle: true, write: false, format: 'esm', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty', '.woff2': 'empty', '.woff': 'empty' },
  });
  bundle = out.outputFiles[0]!.text;
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  browser = await chromium.launch(chromiumLaunchOptions(executable!));
});
afterAll(async () => { await browser?.close(); });

async function open(reduce = false, adjacent = false): Promise<{ page: Page; errors: string[]; logs: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1100, height: 1180 }, deviceScaleFactor: 2, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); else if (m.type() === 'info') logs.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('http://plans.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body class="app"><div id="root"></div></body>' }));
  await page.goto(adjacent ? 'http://plans.test/?adjacent' : 'http://plans.test/');
  for (const file of CSS) await page.addStyleTag({ path: path.join(src, file) });
  await page.addScriptTag({ type: 'module', content: bundle });
  await page.locator('.orch-plan').first().waitFor();
  return { page, errors, logs };
}

const statuses = (page: Page, scope: string) => page.locator(`${scope} .plan-step`).evaluateAll((els) => els.map((e) => e.className.replace('plan-step is-', '')));

it.skipIf(!testBrowserReady())('draws the plan on the card and in the chat, each step opening its chat', async () => {
  const { page, errors, logs } = await open();
  try {
    // The card keeps the work in view: four steps, the first done ones counted above.
    const card = '[data-col="card"] .orchestrator-card:first-child';
    expect(await statuses(page, card)).toEqual(['done', 'active', 'needs_you', 'pending']);
    expect(await page.locator(`${card} .plan-more`).allTextContents()).toEqual(['1 more']);
    expect(await page.locator(`${card} .orch-plan-count`).textContent()).toBe('1 of 5');
    // Each step names its status for a screen reader too, not by colour alone.
    expect(await page.locator(`${card} .plan-step.is-needs_you .plan-sr`).textContent()).toBe(': Needs approval');
    // The chat has every step with its status in words.
    const chat = '[data-col="chat"] .cs-plan:first-child';
    expect(await page.locator(`${chat} .plan-step-word`).allTextContents()).toEqual(['Done', 'In progress', 'Needs approval', 'Waiting', 'To do']);
    expect(await statuses(page, '[data-col="chat"] .cs-plan:nth-child(2)')).toEqual(['done', 'failed', 'blocked', 'skipped']);
    // A step opens its chat, not the orchestrator's.
    await page.locator(`${card} .plan-step.is-active button`).click();
    await page.mouse.move(0, 0);
    expect(logs).toEqual(['open:w-build']);
    // Nothing wider than the card or the chat column.
    const wide = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.orch-plan, .cs-plan')].flatMap((box) => {
      const r = box.getBoundingClientRect();
      return [...box.querySelectorAll<HTMLElement>('*')].filter((el) => el.getBoundingClientRect().right > r.right + 1).map((el) => el.className.toString());
    }));
    expect(wide).toEqual([]);
    if (SHOTS) {
      await page.screenshot({ path: path.join(SHOTS, 'plan-card-and-chat.png') });
      await page.locator('[data-col="card"] .orchestrator-card').first().screenshot({ path: path.join(SHOTS, 'plan-orchestrator-card.png') });
      await page.locator('[data-col="chat"] .cs-plan').first().screenshot({ path: path.join(SHOTS, 'plan-chat.png') });
    }
    // The build finishes and the UI step moves on: their glyphs pop once, the others stay still.
    await page.getByRole('button', { name: 'Advance' }).click();
    // The window moves on with the work: the finished first step is counted above.
    expect(await statuses(page, card)).toEqual(['done', 'active', 'pending', 'pending']);
    expect(await page.locator(`${card} .plan-more`).allTextContents()).toEqual(['1 done above']);
    expect(await page.locator(`${card} .plan-glyph-box.is-changed`).count()).toBe(2);
    expect(await page.locator(`${card} .orch-plan-count`).textContent()).toBe('2 of 5');
    if (SHOTS) {
      await page.waitForTimeout(500);
      await page.locator('[data-col="card"] .orchestrator-card').first().screenshot({ path: path.join(SHOTS, 'plan-card-advanced.png') });
    }
    // Folding the chat's plan keeps its title and count.
    await page.locator(`${chat} .cs-plan-head`).click();
    expect(await page.locator(`${chat} .plan-step`).count()).toBe(0);
    expect(await page.locator(`${chat} .cs-plan-head`).getAttribute('aria-expanded')).toBe('false');
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

it.skipIf(!testBrowserReady())('holds an install step to the install, and lets a finished plan fold and leave the card', async () => {
  const { page, errors } = await open();
  try {
    const art = '[data-col="card"] .orchestrator-card:nth-of-type(3)';
    const cal = '[data-col="card"] .orchestrator-card:nth-of-type(4)';
    // The install is waiting on busy sessions after the chat finished.
    expect(await page.locator(`${art} .orch-plan-count`).textContent()).toBe('4 of 5');
    expect(await page.locator(`${art} .plan-step.is-active .plan-sr`).textContent()).toBe(': Waiting for sessions');
    const delivery = page.locator('[data-col="chat"] .cs-plan:nth-child(3) .plan-step-row').last();
    expect(await delivery.locator('.plan-step-word').textContent()).toBe('Waiting for sessions');
    expect(await delivery.getAttribute('aria-label')).toContain('when busy sessions finish');
    // A plan finished five minutes ago is folded to one line on its card, and in its chat.
    expect((await page.locator(`${cal} .orch-plan.is-folded .plan-done`).textContent())?.replace(/\s+/g, ' ')).toBe('Calendar sync· done');
    if (SHOTS) {
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(SHOTS, 'plan-install-pending-and-folded.png') });
      await page.locator(cal).screenshot({ path: path.join(SHOTS, 'plan-card-folded.png') });
    }
    // The owner opens its chat: the plan shows there folded, and leaves the card for the answer.
    await page.getByRole('button', { name: 'Open the calendar chat' }).click();
    const chat = '[data-col="chat"] .cs-plan:nth-child(4)';
    expect(await page.locator(`${chat} .cs-plan-head`).getAttribute('aria-expanded')).toBe('false');
    expect(await page.locator(`${chat} .cs-plan-count`).textContent()).toBe('2 of 2');
    await page.locator(`${cal} .orch-plan`).waitFor({ state: 'detached' });
    expect(await page.locator(`${cal} .project-chat-excerpt`).textContent()).toBe('Calendar sync is fixed and merged.');
    // It can be opened again from the chat.
    await page.locator(`${chat} .cs-plan-head`).click();
    expect(await page.locator(`${chat} .plan-step-word`).allTextContents()).toEqual(['Done', 'Released v1.2.3']);
    if (SHOTS) await page.locator(chat).screenshot({ path: path.join(SHOTS, 'release-check-chat.png') });
    // The install lands (the Mac runs v0.1.10): the plan shows whole with Done, before it folds in a minute.
    await page.getByRole('button', { name: 'Advance' }).click();
    expect(await page.locator(`${art} .orch-plan.is-settled .orch-plan-count`).textContent()).toBe('Done');
    const settled = page.locator('[data-col="chat"] .cs-plan:nth-child(3)');
    expect(await settled.locator('.cs-plan-head').getAttribute('aria-expanded')).toBe('false');
    await settled.locator('.cs-plan-head').click();
    expect(await settled.locator('.plan-step-word').last().textContent()).toBe('Installed v0.1.10');
    expect(await page.locator(`${art} .plan-step.is-done`).count()).toBe(2);
    if (SHOTS) { await page.waitForTimeout(500); await page.locator(art).screenshot({ path: path.join(SHOTS, 'plan-card-settled.png') }); }
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

it.skipIf(!testBrowserReady())('with Reduce Motion nothing in a plan moves, and the shapes still tell the states apart', async () => {
  const { page, errors } = await open(true);
  try {
    await page.getByRole('button', { name: 'Advance' }).click();
    const running = await page.evaluate(() => [...document.querySelectorAll('.orch-plan, .cs-plan')].flatMap((s) => s.getAnimations({ subtree: true })).length);
    expect(running).toBe(0);
    const shapes = await page.locator('.plans-legend svg').evaluateAll((els) => els.map((e) => e.innerHTML));
    expect(new Set(shapes).size).toBe(shapes.length);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

it.skipIf(!testBrowserReady())('keeps long plan titles and all four step targets inside their board slot', async () => {
  const { page, errors, logs } = await open(true, true);
  try {
    const card = page.locator('.orchestrator-card');
    const worker = page.locator('[data-card-id="worker"]');
    const rows = card.locator('.plan-step-row');
    // The reference image has a 248px worker in a 232px board column.
    for (const scale of [1, 1.07]) {
      await page.locator('.board').evaluate((el, k) => { el.style.transform = `scale(${k})`; }, scale);
      const box = (await card.boundingBox())!;
      const next = (await worker.boundingBox())!;
      expect(box.width).toBeCloseTo(COLUMN_W * scale, 1);
      expect(next.x - box.x - box.width).toBeCloseTo(COLUMN_GAP * scale, 1);
      expect(next.y).toBeCloseTo(box.y, 1);

      const outside = await card.evaluate(el => {
        const cardBox = el.getBoundingClientRect();
        return [...el.querySelectorAll('.orch-plan, .orch-plan *')].filter(child => {
          const r = child.getBoundingClientRect();
          return r.left < cardBox.left - 0.01 || r.right > cardBox.right + 0.01 ||
            r.top < cardBox.top - 0.01 || r.bottom > cardBox.bottom + 0.01;
        }).map(child => child.className.toString());
      });
      expect(outside).toEqual([]);
      const boxes = await rows.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON() as DOMRect));
      expect(boxes).toHaveLength(4);
      const head = (await card.locator('.orch-plan-head').boundingBox())!;
      let previousBottom = head.y + head.height;
      for (const row of boxes) {
        expect(row.top).toBeGreaterThanOrEqual(previousBottom - 0.01);
        expect(row.height).toBeCloseTo(24 * scale, 1);
        previousBottom = row.bottom;
      }
    }

    // Each truncated title stays available on hover. The linked row keeps its full accessible name.
    const labels = await card.locator('.plan-step-title').evaluateAll(els => els.map(el => ({
      text: el.textContent, tip: el.closest('li')?.title, truncated: el.scrollWidth > el.clientWidth,
    })));
    for (const label of labels) {
      expect(label.truncated).toBe(true);
      expect(label.tip?.split('\n')[0]).toBe(label.text);
    }
    const link = card.getByRole('button', { name: labels[2]!.text!, exact: false });
    await link.focus();
    await link.press('Enter');
    expect(logs).toEqual(['open:worker']);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});
