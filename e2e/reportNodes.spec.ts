import { expect, test } from '@playwright/test';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { demoSnapshot } from '../server/demo.ts';
import { demoUsageSummary } from '../server/usage/demo.ts';
import { ProcessReports, restoreReportKinds } from '../server/agent/processReports.ts';
import { applyLayoutOp } from '../server/layoutOps.ts';
import type { Layout } from '../shared/types.ts';
import { loadFixture } from './boardFixture.ts';
import { pickDropdown } from './dropdown.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

for (const zoom of [1, 0.75]) test(`process report moves, reflows and retains its width at ${zoom}x`, async ({ page }) => {
  let now = +new Date(2026, 11, 2, 10);
  const s = demoSnapshot(now);
  const garden = s.layout.zones.find(zone => zone.id === 'folder:garden-dashboard')!;
  Object.assign(garden, { x: 1020, y: 95 });
  s.layout.zones = [garden];
  s.sessions = s.sessions.filter(session => session.folder === 'garden-dashboard');
  const reports = await ProcessReports.open(null, {
    layout: () => s.layout, apply: op => { s.layout = applyLayoutOp(s.layout, op); },
    usage: async () => demoUsageSummary('30d', now, '/fixture'),
  }, () => now);
  try {
    for (let n = 0; n < 12; n++) reports.record('completed', 45000);
    reports.record('stopped');
    reports.failure({ project: 'Garden', action: 'continue_chat', reason: 'permission', origin: 'garden-check' });
    now += 86400000;
    await reports.publish();
  } finally { await reports.stop(); }

  const report = s.layout.notes![0]!;
  const originalText = report.text;
  // The original publisher saved plain notes and the full measured text height.
  delete report.kind;
  delete report.widget;
  Object.assign(report, { width: 248, height: 1300 });
  s.layout = restoreReportKinds(s.layout);
  const restored = s.layout.notes![0]!;
  const zone = s.layout.zones.at(-1)!;
  Object.assign(zone, { x: 425, y: 95 });
  await page.addInitScript(k => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 45, y: 35, k })), zoom);
  await loadFixture(page, s, true);
  await page.goto('http://board.test/');
  await page.evaluate(() => document.fonts.ready);
  const node = page.locator(`[data-note-id="${report.id}"]`);
  const summary = node.locator('.bn-report-summary');
  const grip = node.getByRole('separator', { name: 'Report width' });
  const more = node.getByRole('button', { name: 'Full report' });
  const saved = () => page.evaluate(id => (JSON.parse(localStorage.getItem('fixture-layout') ?? '{"notes":[]}') as Layout).notes?.find(n => n.id === id), report.id);
  const shot = async (name: string) => {
    if (process.env.REPORT_NODE_SHOTS) await page.screenshot({ animations: 'disabled', path: path.join(process.env.REPORT_NODE_SHOTS, `${name}-${zoom}.png`) });
  };
  await expect(node).toBeVisible();
  await node.getByRole('button', { name: 'Current usage' }).click();
  const account = page.getByRole('dialog', { name: 'Settings' });
  await expect(account.getByRole('button', { name: 'Account', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(account.locator('.us-history')).not.toHaveAttribute('open', '');
  await account.getByRole('button', { name: 'Close', exact: true }).click();
  const width = () => node.evaluate((n: HTMLElement) => n.offsetWidth);
  const height = () => node.evaluate((n: HTMLElement) => n.offsetHeight);
  await expect.poll(async () => (await node.boundingBox())!.width / await width()).toBeCloseTo(zoom, 2);
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  await expect(summary.locator('.wk-stat')).toHaveText(['Finished12', 'Stopped1']);
  await expect(summary).toContainText('Garden');
  await expect.poll(height).toBeLessThan(210);
  await more.click();
  await expect(node.locator('.bn-content')).toContainText('Subscription usage');
  await node.getByRole('button', { name: 'Hide details' }).click();
  await expect.poll(height).toBeLessThan(210);
  expect(s.layout.notes?.find(note => note.id === report.id)).toEqual(restored);
  const initialHeight = await height();
  const before = (await node.boundingBox())!;
  expect(before.width / await width()).toBeCloseTo(zoom, 2);
  await shot('compact');
  const box = (await grip.boundingBox())!;
  await drag(box.x + box.width / 2, box.y + box.height / 2, 248 * zoom, 40 * zoom);
  await expect.poll(width).toBe(496);
  expect(await height()).toBeLessThanOrEqual(initialHeight);
  const after = (await node.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  await expect.poll(async () => (await saved())?.width).toBe(496);
  await page.mouse.move(15, 20);
  await shot('wide');
  if (process.env.REPORT_NODE_SHOTS) await writeFile(path.join(process.env.REPORT_NODE_SHOTS, `bounds-${zoom}.json`),
    JSON.stringify({ zoom, restoredWidth: 248, restoredHeight: 1300, compact: before, wide: after, compactHeight: initialHeight, wideHeight: await height() }, null, 2));
  await page.reload();
  await expect(grip).toHaveAttribute('aria-valuenow', '496');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(node.locator('.bn-content')).toContainText('Subscription usage');
  expect((await saved())?.text).toBe(originalText);
  const body = node.locator('.bn-content');
  await body.hover();
  const camera = page.locator('.board');
  const transform = await camera.evaluate(board => getComputedStyle(board).transform);
  await page.mouse.wheel(0, 1400);
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(node.getByText('Expires after 14 days.', { exact: false })).toBeInViewport();
  expect(await camera.evaluate(board => getComputedStyle(board).transform)).toBe(transform);
  await shot('details');
  await node.getByRole('button', { name: 'Hide details' }).click();
  await expect(more).toBeVisible();

  const picker = page.getByRole('combobox', { name: 'Board zone' });
  await pickDropdown(picker, zone.id);
  await expect(page.getByRole('region', { name: 'Process reports' })).toHaveClass(/is-bare/);
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(width).toBe(480);
  await page.waitForTimeout(500); // camera settles before starting a pointer drag
  const focused = (await grip.boundingBox())!;
  const k = (await node.boundingBox())!.width / await width();
  await drag(focused.x + focused.width / 2, focused.y + focused.height / 2, -320 * k, 0);
  await expect.poll(width).toBe(160);
  await expect(more).toBeInViewport();
  await shot('narrow');

  const oldPlace = (await saved())!.place;
  const handle = (await summary.boundingBox())!;
  await drag(handle.x + 15, handle.y + 10, 60, 32);
  await expect.poll(async () => (await saved())?.place).not.toEqual(oldPlace);
  await expect(more).toBeVisible();
  await expect.poll(width).toBe(160);
  await page.evaluate(async id => {
    await window.canvas!.layoutOp({ type: 'editNote', id, patch: { text: 'Outcome: Review complete\n\nNext step: Share the findings.' } });
  }, report.id);
  await expect(summary).toContainText('Review complete');
  await expect(summary).toContainText('Share the findings.');
  await page.reload();
  await expect(summary).toContainText('Review complete');
  await expect(grip).toHaveAttribute('aria-valuenow', '160');
});
