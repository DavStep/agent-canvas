import { pickDropdown } from './dropdown.ts';
import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { session } from '../web/src/testSession.ts';
import { demoSnapshot } from '../server/demo.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('one zone shares the board and rail selection, keeps dependencies and survives reload', async ({ page, browser }) => {
  const now = Date.now();
  const snapshot = demoSnapshot(now);
  const folder = 'garden-dashboard', cwd = snapshot.sessions.find(s => s.folder === folder)!.cwd!;
  snapshot.sessions.push(session({ id: 'project', name: 'Dashboard orchestrator', folder, cwd, stateSince: now }),
    session({ id: 'verify', name: 'Verify export', chatKind: 'infra', folder, cwd, stateSince: now }));
  snapshot.projectChats = { [cwd]: 'project' };
  snapshot.plans = [{ owner: 'project', title: 'Dashboard release', createdAt: now, updatedAt: now,
    steps: [{ id: 'schema', title: 'Check schema' }, { id: 'chart', title: 'Test chart', chat: 'demo-dbviz' }] }];
  snapshot.layout.notes = [{ id: 'note:1212abcd', place: { zone: 'folder:garden-dashboard', col: 0, left: 0, top: 190 },
    title: 'Export checks', text: 'Compare chart labels at desktop and mobile widths.', hueIndex: 6, width: 232, height: 100 }];
  // The test build works from the local sample snapshot, with no Electron process or live services.
  const collectCPU = !!process.env.ZONE_FOCUS_CPU;
  if (collectCPU) test.setTimeout(195_000);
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
  const samples: Record<string, Record<string, number>> = {};
  async function sampleCPU(name: string) {
    if (!collectCPU || !shots) return;
    const cdp = await browser.newBrowserCDPSession();
    await page.waitForTimeout(60_000);
    const cpu = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo;
    const start = await cpu(), t = performance.now();
    await page.waitForTimeout(5_000);
    const end = await cpu(), seconds = (performance.now() - t) / 1000;
    const usage: Record<string, number> = {};
    for (const p of end.filter(p => p.type === 'renderer' || p.type === 'GPU')) {
      const before = start.find(q => q.id === p.id);
      if (before) usage[p.type] = (usage[p.type] ?? 0) + 100 * (p.cpuTime - before.cpuTime) / seconds;
    }
    samples[name] = Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, Math.round(v * 10) / 10]));
    await fs.writeFile(path.join(shots, 'idle-cpu.json'), JSON.stringify(samples, null, 2));
    await cdp.detach();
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
  await sampleCPU('allZones');
  const dashboard = page.locator('[data-zone-id="folder:garden-dashboard"]');
  const cardSlots = () => dashboard.locator('[data-card-id]').evaluateAll(nodes => nodes.map(n => {
    const el = n as HTMLElement;
    return [el.dataset.cardId, el.style.left, el.style.top];
  }));
  const slots = await cardSlots();
  await pickDropdown(picker, 'folder:garden-dashboard');
  await expect(rail).toHaveAttribute('value', 'folder:garden-dashboard');
  await expect(zone).toHaveCount(1);
  await expect(zone).toHaveClass(/is-bare/);
  await expect(zone).toHaveCSS('padding', '0px');
  await expect(zone.locator('.zone-label')).toHaveCSS('opacity', '0');
  await expect(page.locator('.board-overview')).toContainText('1 working');
  await expect(page.locator('.link-offboard')).toContainText('garden-sim');
  await expect(page.locator('.link-line')).toHaveCount(1);
  await expect(page.locator('.link-line .link-path')).toHaveAttribute('d', /M/);
  await page.waitForTimeout(600);
  await expect(zone.locator('[data-item-id="note:1212abcd"]')).toBeVisible();
  await expect(zone.locator('.infra-chip')).toBeVisible();
  await expect(zone.getByText('Test chart', { exact: true })).toBeVisible();
  expect(await cardSlots()).toEqual(slots);
  await capture('02-one-zone.png');
  await sampleCPU('focusedZone');
  const older = zone.locator('.zone-earlier-toggle');
  await older.click();
  await expect(older).toHaveAttribute('aria-expanded', 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(zone).toHaveCount(1);
  await expect(picker).toHaveAttribute('value', 'folder:garden-dashboard');
  await expect(older).toHaveAttribute('aria-expanded', 'true');
  await older.click();
  await page.keyboard.press('Escape');
  await expect(zone).toHaveCount(4);
  await expect(picker).toHaveAttribute('value', '');
  await expect(page.locator('.link-offboard')).toHaveCount(0);
  await page.waitForTimeout(800);
  await capture('03-back.png');
  await pickDropdown(rail, 'folder:sailcloth-io');
  await expect(picker).toHaveAttribute('value', 'folder:sailcloth-io');
  await page.getByRole('button', { name: 'Show all zones', exact: true }).click();
  await expect(zone).toHaveCount(4);
  await page.locator('[data-zone-id="folder:garden-sim"] .zone-label .name').dblclick();
  await expect(picker).toHaveAttribute('value', 'folder:garden-sim');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit garden-sim zone' }).click();
  await page.getByRole('button', { name: 'Focus zone' }).click();
  await expect(picker).toHaveAttribute('value', 'folder:garden-sim');
});
