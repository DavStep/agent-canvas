import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('one zone shares the board and rail selection, keeps dependencies and survives reload', async ({ page, browser }) => {
  const snapshot = demoSnapshot(Date.now());
  snapshot.runs = [{
    id: 'release', target: { kind: 'session', id: 'demo-dbviz' }, node: 'demo-dbviz', folder: 'garden-dashboard',
    edges: [{ from: 'demo-reconnect', state: 'working' }, { from: 'demo-mcp', state: 'done' }],
    mode: 'all', prompt: 'Verify dashboard', handOff: false, by: 'owner', createdAt: 1, status: 'started', reason: 'Started',
  }];
  await page.addInitScript(s => {
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: (value: typeof s) => void) => { queueMicrotask(() => cb(s)); return () => {}; },
      layoutOp: async () => {}, onOpenSession: () => () => {}, projectChat: async () => null,
      accounts: async () => { throw new Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      permissions: async () => ({ notifications: 'on' }), onPreview: () => () => {}, onPreviewZoom: () => () => {},
    } });
  }, snapshot);
  await page.route('http://board.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: path.join('web/dist', file) });
  });
  const shots = process.env.ZONE_FOCUS_SHOTS;
  async function capture(name: string) {
    if (shots) await page.screenshot({ path: path.join(shots, name) });
  }
  await page.goto('http://board.test/');
  const picker = page.getByRole('combobox', { name: 'Board zone' });
  const rail = page.getByRole('combobox', { name: 'Filter by zone' });
  const zone = page.locator('.zone');
  await expect(zone).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  await page.getByTitle('Fit all zones (F)').click();
  await page.waitForTimeout(800);
  await capture('01-all-zones.png');
  await picker.selectOption('folder:garden-dashboard');
  await expect(rail).toHaveValue('folder:garden-dashboard');
  await expect(zone).toHaveCount(1);
  await expect(zone).toHaveClass(/is-bare/);
  await expect(zone).toHaveCSS('padding', '0px');
  await expect(zone.locator('.zone-label')).toHaveCSS('opacity', '0');
  await expect(page.locator('.board-overview')).toContainText('1 working');
  await expect(page.locator('.link-offboard')).toContainText('garden-sim');
  await expect(page.locator('.link-line')).toHaveCount(1);
  await expect(page.locator('.link-line .link-path')).toHaveAttribute('d', /M/);
  await page.waitForTimeout(600);
  await capture('02-one-zone.png');
  if (shots) {
    const cdp = await browser.newBrowserCDPSession();
    const cpu = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo;
    const start = await cpu(), t = performance.now();
    await page.waitForTimeout(2500);
    const end = await cpu(), seconds = (performance.now() - t) / 1000;
    const usage = end.filter(p => p.type === 'renderer' || p.type === 'GPU').map(p => ({
      type: p.type, percentOfOneCore: Math.round(1000 * (p.cpuTime - (start.find(q => q.id === p.id)?.cpuTime ?? p.cpuTime)) / seconds) / 10,
    }));
    await fs.writeFile(path.join(shots, 'idle-cpu.json'), JSON.stringify({ seconds, usage }, null, 2));
    await cdp.detach();
  }
  await page.reload();
  await expect(zone).toHaveCount(1);
  await expect(picker).toHaveValue('folder:garden-dashboard');
  await page.keyboard.press('Escape');
  await expect(zone).toHaveCount(4);
  await expect(picker).toHaveValue('');
  await expect(page.locator('.link-offboard')).toHaveCount(0);
  await page.waitForTimeout(800);
  await capture('03-back.png');
  await rail.selectOption('folder:sailcloth-io');
  await expect(picker).toHaveValue('folder:sailcloth-io');
  await page.getByRole('button', { name: 'Show all zones', exact: true }).click();
  await expect(zone).toHaveCount(4);
  await page.locator('[data-zone-id="folder:garden-sim"] .zone-label .name').dblclick();
  await expect(picker).toHaveValue('folder:garden-sim');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit garden-sim zone' }).click();
  await page.getByRole('button', { name: 'Focus zone' }).click();
  await expect(picker).toHaveValue('folder:garden-sim');
});
