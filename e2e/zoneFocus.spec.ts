import { pickDropdown } from './dropdown.ts';
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { session } from '../web/src/testSession.ts';
import { demoSnapshot } from '../server/demo.ts';
import { applyLayoutOp } from '../server/layoutOps.ts';
import type { Layout, LayoutOp } from '../shared/types.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

async function loadFixture(page: Page, snapshot: ReturnType<typeof demoSnapshot>, persist = false) {
  if (persist) await page.exposeFunction('fixtureLayoutOp', (op: LayoutOp) => {
    snapshot.layout = applyLayoutOp(snapshot.layout, op);
    return snapshot.layout;
  });
  await page.addInitScript(({ s, persist }) => {
    let publish: ((value: typeof s) => void) | undefined;
    const saved = persist && localStorage.getItem('fixture-layout');
    if (saved) s.layout = JSON.parse(saved);
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: (value: typeof s) => void) => {
        publish = cb;
        const update = () => {
          const next = structuredClone(s);
          next.generatedAt++;
          next.sessions[0]!.name = 'Updated during travel';
          cb(next);
        };
        window.addEventListener('fixture-update', update);
        queueMicrotask(() => cb(s));
        return () => window.removeEventListener('fixture-update', update);
      },
      layoutOp: async (op: LayoutOp) => {
        if (!persist) return;
        s.layout = await (window as unknown as { fixtureLayoutOp(op: LayoutOp): Promise<Layout> }).fixtureLayoutOp(op);
        localStorage.setItem('fixture-layout', JSON.stringify(s.layout));
        publish?.({ ...s, generatedAt: ++s.generatedAt });
      }, onOpenSession: () => () => {}, projectChat: async () => null,
      accounts: async () => { throw new Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      permissions: async () => ({ notifications: 'on' }), onPreview: () => () => {}, onPreviewZoom: () => () => {},
    } });
  }, { s: snapshot, persist });
  await page.route('http://board.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: path.join('web/dist', file) });
  });
}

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
  await loadFixture(page, snapshot);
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

test('zone travel reverses, retargets and yields to the owner on a populated board', async ({ page }) => {
  const snapshot = demoSnapshot(Date.now(), 'large');
  snapshot.layout.zones.forEach((zone, i) => { zone.x = (i % 3) * 860; zone.y = Math.floor(i / 3) * 1080; });
  await page.addInitScript(() => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 82, y: 83, k: 0.85 })));
  await loadFixture(page, snapshot);
  await page.goto('http://board.test/');
  const board = page.locator('.board');
  const zones = board.locator('[data-zone-id]');
  const picker = page.getByRole('combobox', { name: 'Board zone' });
  const first = snapshot.layout.zones[0]!.id, second = snapshot.layout.zones[1]!.id;
  const zone = (id: string) => board.locator(`[data-zone-id="${id}"]`);
  const transform = () => board.evaluate(el => el.style.transform);
  const enter = (id: string) => zone(id).locator('.zone-label .name').dispatchEvent('dblclick');
  const back = () => page.getByRole('button', { name: 'Show all zones', exact: true }).dispatchEvent('click');
  await expect(zones).toHaveCount(snapshot.layout.zones.length);
  const overview = await transform();

  // The outgoing cards remain painted together during the fade but cannot receive input.
  await enter(first);
  await expect(zone(second)).toHaveAttribute('inert', '');
  await back();
  await enter(second);
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-update')));
  await expect(picker).toHaveAttribute('value', second);
  await expect(zones).toHaveCount(1);
  await pickDropdown(picker, first);
  await expect(zone(first).getByText('Updated during travel', { exact: true })).toBeVisible();

  // A long main-thread frame must land the latest trip. No later callback may pull it back.
  const settled = await transform();
  await back();
  await page.evaluate(() => { const until = performance.now() + 520; while (performance.now() < until) { /* stalled frame */ } });
  await expect.poll(transform).toBe(overview);
  expect(overview).not.toBe(settled);
  await expect(zones).toHaveCount(snapshot.layout.zones.length);
  await expect(board.locator('[inert][data-zone-id], [data-zone-placeholder]')).toHaveCount(0);

  await enter(first);
  const workspace = page.locator('.workspace');
  await workspace.dispatchEvent('wheel', { deltaY: -12, ctrlKey: true, clientX: 800, clientY: 460 });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const interrupted = await transform();
  await page.waitForTimeout(520);
  expect(await transform()).toBe(interrupted);
  await back();
  await expect.poll(transform).toBe(overview);

  // Start a background drag during the next trip, then release and check the camera stays put.
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.mouse.move(820, 410);
  await page.keyboard.down('Space');
  await expect(workspace).toHaveClass(/is-space-pan/);
  await enter(second);
  await page.mouse.down();
  await expect(workspace).toHaveClass(/is-panning/);
  const atPress = await board.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).e);
  await page.mouse.move(730, 370, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  expect(await board.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).e)).toBeCloseTo(atPress - 90, 1);
  const dragged = await transform();
  await page.waitForTimeout(520);
  expect(await transform()).toBe(dragged);
  await back();
  await expect.poll(transform).toBe(overview);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(second);
  await expect(zones).toHaveCount(1);
  await back();
  expect(await transform()).toBe(overview);
  await expect(zones).toHaveCount(snapshot.layout.zones.length);
});

test('a focused zone widens sideways and keeps its orchestrator anchored after reload', async ({ page }) => {
  const snapshot = demoSnapshot(Date.now());
  const id = 'folder:garden-dashboard';
  const project = snapshot.layout.zones.find(z => z.id === id)!;
  project.size = { width: 264, minHeight: 240 };
  const workerId = 'demo-dbviz';
  snapshot.layout.slots = { [id]: { columns: [[workerId]], earlier: [],
    frames: { ['@project:' + id]: { left: 370, top: 210, width: 244, height: 96 } } } };
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadFixture(page, snapshot, true);
  await page.goto('http://board.test/');
  const zone = page.locator(`[data-zone-id="${id}"]`);
  await zone.locator('.zone-label .name').dispatchEvent('dblclick');
  const anchor = zone.locator('.orchestrator-card');
  const position = (el: HTMLElement) => [el.offsetLeft, el.offsetTop];
  const handle = zone.getByRole('button', { name: 'Resize garden-dashboard zone width' });
  await expect(handle).toBeVisible();
  expect(await anchor.evaluate(position)).toEqual([0, 0]);
  const projectBox = (await anchor.boundingBox())!;
  await page.mouse.move(projectBox.x + 12, projectBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(projectBox.x + projectBox.width + 40, projectBox.y + 35, { steps: 6 });
  await expect(zone.locator('.board-item-slot')).toHaveCount(0);
  await page.mouse.up();
  expect(await anchor.evaluate(position)).toEqual([0, 0]);
  await expect(page.locator('.chat-screen')).toHaveCount(0);
  const grip = (await handle.boundingBox())!;
  const scale = await zone.evaluate((el: HTMLElement) => el.getBoundingClientRect().width / el.offsetWidth);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 94 * scale, grip.y + grip.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  const size = () => page.evaluate(id => (JSON.parse(localStorage.getItem('fixture-layout')!) as Layout).zones.find(z => z.id === id)?.size, id);
  await expect.poll(size).toMatchObject({ width: 370, minHeight: 240 }); // The 244 px project card set the initial content width.
  await handle.press('ArrowRight');
  await expect.poll(size).toMatchObject({ width: 626, minHeight: 240 });
  const worker = zone.locator(`[data-card-id="${workerId}"]`);
  const area = (await zone.locator(':scope > .cards').boundingBox())!;
  // Make room on screen for a drop beyond even the widened zone.
  const ws = page.locator('.workspace');
  await ws.dispatchEvent('wheel', { deltaX: 330, deltaY: 0 });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const origin = (await zone.locator(':scope > .cards').boundingBox())!;
  const start = (await worker.boundingBox())!;
  expect(origin.x).toBeLessThan(area.x);
  await page.mouse.move(start.x + 18, start.y + 14);
  await page.mouse.down();
  await page.mouse.move(origin.x + 665 * scale + 18, origin.y + 14, { steps: 10 });
  const marker = zone.locator('.board-item-slot');
  await expect(marker).toHaveAttribute('data-left', /66[4-6]/);
  await page.mouse.up();
  await expect.poll(() => worker.evaluate(position).then(p => p[0])).toBeCloseTo(665, -1);
  const right = await worker.evaluate(position);
  expect(right[1]).toBe(0);
  expect(await anchor.evaluate(position)).toEqual([0, 0]);
  if (process.env.ZONE_FOCUS_SHOTS) await page.screenshot({ path: path.join(process.env.ZONE_FOCUS_SHOTS, 'horizontal-layout.png') });
  await page.reload();
  await expect.poll(() => worker.evaluate(position)).toEqual(right);
  await page.getByRole('button', { name: 'Show all zones', exact: true }).click();
  await expect.poll(() => worker.evaluate(position)).toEqual(right);
  expect(await anchor.evaluate(position)).toEqual([0, 0]);
});
