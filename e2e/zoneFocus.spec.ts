import { pickDropdown } from './dropdown.ts';
import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { session } from '../web/src/testSession.ts';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture, serveBoard } from './boardFixture.ts';
import type { ProjectRunState } from '../shared/projectRun.ts';
import type { CanvasBridge } from '../shared/bridge.ts';
import type { Layout } from '../shared/types.ts';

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
  const legacyProject = { left: 0, top: 0, width: 680, height: 64 };
  snapshot.layout.slots = { 'folder:garden-dashboard': {
    columns: [['project', 'demo-dbviz', 'verify']], earlier: [], frames: { '@project:folder:garden-dashboard': legacyProject },
  } };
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
  // A linked plan lives on the orchestrator. Only multi-step workflows add a separate tile.
  const project = zone.locator('.orchestrator-card');
  await expect(project.getByText('Test chart', { exact: true })).toBeVisible();
  await expect(zone.locator('.wf-map-tile')).toHaveCount(0);
  expect(await project.evaluate((el: HTMLElement) => [el.offsetWidth, el.scrollHeight <= el.clientHeight])).toEqual([232, true]);
  const box = (await project.boundingBox())!;
  const last = (await project.getByText('Test chart', { exact: true }).boundingBox())!;
  expect(last.y + last.height).toBeLessThan(box.y + box.height);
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
  await page.addInitScript(() => {
    if (!localStorage.getItem('agent-canvas:view')) localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 82, y: 83, k: 0.85 }));
  });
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
  const cursor = page.locator('[data-pan-cursor]');
  await expect(cursor).toHaveCount(1);
  await expect(cursor).toHaveCSS('cursor', 'grab');
  await enter(second);
  await page.mouse.down();
  await expect(workspace).toHaveClass(/is-panning/);
  await expect(cursor).toHaveCSS('cursor', 'grabbing');
  const atPress = await board.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).e);
  await page.mouse.move(730, 370, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(cursor).toHaveCount(0);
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

  // A burst with reversals can arrive before one animation frame. The camera
  // must apply every delta and save the resulting overview pose.
  const start = await board.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).e);
  await workspace.evaluate(el => {
    for (const deltaX of [16, 8, -12, -5, 2]) {
      el.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }));
    }
  });
  await expect.poll(() => board.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).e)).toBeCloseTo(start - 9, 2);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-canvas:view')!).x)).toBeCloseTo(start - 9, 2);
  const panned = await transform();
  await page.reload();
  await expect.poll(transform).toBe(panned);
});

test('a focused zone widens sideways and keeps its orchestrator anchored after reload', async ({ page }) => {
  const snapshot = demoSnapshot(Date.now());
  const id = 'folder:garden-dashboard';
  const project = snapshot.layout.zones.find(z => z.id === id)!;
  project.size = { width: 264, minHeight: 240 };
  const workerId = 'demo-dbviz';
  const legacy = { left: 370, top: 210, width: 244, height: 96 };
  snapshot.layout.slots = { [id]: { columns: [[workerId]], earlier: [],
    frames: { ['@project:' + id]: legacy } } };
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
  const dimensions = () => anchor.evaluate((el: HTMLElement) => ({ width: el.offsetWidth, height: el.offsetHeight }));
  const before = await dimensions();
  expect(before.width).toBe(232);
  const projectBox = (await anchor.boundingBox())!;
  // The former resize corner picks up the orchestrator like the rest of its surface.
  await page.mouse.move(projectBox.x + projectBox.width - 8, projectBox.y + projectBox.height - 8);
  await page.mouse.down();
  await page.mouse.move(projectBox.x + projectBox.width + 40, projectBox.y + 35, { steps: 6 });
  await expect(zone.locator('.board-item-slot')).toBeVisible();
  expect(await dimensions()).toEqual(before);
  await page.keyboard.press('Escape');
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
  await expect.poll(size).toMatchObject({ width: 358, minHeight: 240 });
  await handle.press('ArrowRight');
  await expect.poll(size).toMatchObject({ width: 614, minHeight: 240 });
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
  // Overview projects parked cards back into their zone. Refocusing restores the signed anchor.
  await expect.poll(() => worker.evaluate(position)).toEqual([256, 0]);
  expect(await anchor.evaluate(position)).toEqual([0, 0]);
  await zone.locator('.zone-label .name').dispatchEvent('dblclick');
  await expect.poll(() => worker.evaluate(position)).toEqual(right);
  const saved = await page.evaluate(({ id, workerId }) =>
    (JSON.parse(localStorage.getItem('fixture-layout')!) as Layout).slots?.[id]?.frames?.[workerId], { id, workerId });
  expect(saved).toEqual({ left: right[0], top: right[1], outside: true });
});

test('focused project controls follow the zone beside Fit, including over a docked preview', async ({ page }) => {
  const snapshot = demoSnapshot(Date.now());
  const first = 'garden-sim', second = 'garden-dashboard';
  const root = (name: string) => snapshot.sessions.find(s => s.folder === name)!.cwd!;
  for (const name of ['Review level pacing', 'Polish controller hints', 'Update encounter art', 'Check build status', 'Review field army']) {
    snapshot.sessions.push(session({ id: 'fixture-' + snapshot.sessions.length, name, folder: first, cwd: root(first), stateSince: Date.now() }));
  }
  await page.addInitScript(({ snapshot, firstRoot }) => {
    localStorage.setItem('agent-canvas:panel-width', '680');
    const preview = { url: 'http://fixture.local/', loading: false, canGoBack: false, error: null };
    const bridge: Partial<CanvasBridge> = {
      onSnapshot: cb => { queueMicrotask(() => cb(snapshot)); return () => {}; },
      layoutOp: async () => {}, onOpenSession: () => () => {}, projectChat: async () => null, existingFolders: async paths => paths,
      accounts: async () => { throw Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      onPreview: () => () => {}, onPreviewZoom: () => () => {},
      onProjectRun: (cwd, cb) => {
        const target = { id: 'board', name: cwd === firstRoot ? 'Preview' : 'Dashboard', type: 'url' as const, url: preview.url };
        const state: ProjectRunState = {
          setup: { revision: 'sample', text: null, targets: cwd === firstRoot ? [target] : [target, { id: 'check', type: 'terminal', command: 'check', name: 'Check' }] },
          selected: 'board', results: [{ target, url: preview.url, instance: cwd, status: cwd === firstRoot ? 'running' : 'open' }], output: '',
        };
        cb(state); return () => {};
      },
      projectRunWatch: async () => {}, projectRunOutput: async () => {},
      projectRunAction: async (cwd, op) => { sessionStorage.setItem('sample-action', JSON.stringify([cwd, op.kind, 'id' in op && op.id])); },
      onRunGuest: (_instance, cb) => { queueMicrotask(() => cb({ src: 'about:blank', partition: 'fixture' })); return () => {}; },
      onRunPreview: () => () => {}, projectRunPreview: async () => preview,
      openChat: async id => ({ sessionId: id, provider: 'claude', owner: 'here', title: 'Dashboard checks', cwd: firstRoot,
        items: [], hasOlder: false, turn: 'idle', model: 'm', models: [], mode: 'default', modes: [], banner: null }),
      closeChat: () => {}, onChat: () => () => {}, markSeen: async () => {}, preview: async () => preview,
      permissions: async () => ({ notifications: 'on' }),
      canOpenInEditor: async () => false, listFiles: async () => ({ entries: [], truncated: false }),
      options: async () => { throw Error('Offline fixture'); }, getSettings: async () => { throw Error('Offline fixture'); },
    };
    window.canvas = bridge as CanvasBridge;
  }, { snapshot, firstRoot: root(first) });
  await serveBoard(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://board.test/');
  const camera = page.locator('.board-view-tools');
  const picker = page.getByRole('combobox', { name: 'Board zone' });
  const controls = camera.locator('.focused-zone-actions');
  const shots = process.env.FOCUSED_ACTION_SHOTS;
  async function capture(name: string) {
    if (shots) await page.screenshot({ path: path.join(shots, name + '.png') });
  }
  async function reachable() {
    for (const button of await camera.getByRole('button').all()) {
      expect(await button.evaluate(el => {
        const b = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
      }), await button.getAttribute('title') ?? undefined).toBe(true);
    }
  }
  await expect(controls).toHaveCount(0);
  await pickDropdown(picker, 'folder:' + first);
  await expect(controls).toHaveAccessibleName('Actions for ' + first);
  await expect(controls).toContainText('10 sessions');
  const run = controls.getByRole('button', { name: 'Run Preview', exact: true });
  await expect(run.locator('circle')).toHaveCount(1);
  await expect(run).toHaveAttribute('data-run-root', root(first));
  const tidy = controls.getByTitle('Refresh conversation order');
  await expect(tidy).toHaveAccessibleName('Tidy ' + first);
  await tidy.click();
  await reachable();
  await capture('focused-actions');
  await run.focus();
  await run.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Run targets for ' + first });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  const menuBox = (await menu.boundingBox())!, runBox = (await run.boundingBox())!;
  expect(menuBox.y + menuBox.height).toBeLessThan(runBox.y);
  await capture('run-targets');
  await page.keyboard.press('Escape');
  await expect(run).toBeFocused();
  await run.click({ button: 'right' });
  await expect(menu.getByText('Edit run setup…')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pickDropdown(picker, 'folder:' + second);
  await expect(menu).toBeHidden();
  await expect(controls.locator('.run-trigger')).toHaveAttribute('data-run-root', root(second));
  await pickDropdown(picker, 'folder:' + first);
  await expect(controls.locator('.run-trigger')).toHaveCount(1);
  await expect(run.locator('circle')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await run.click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('sample-action')!))).toEqual([root(first), 'start', 'board']);
  await page.setViewportSize({ width: 1100, height: 700 });
  await camera.getByTitle('Fit ' + first + ' (F)').click();
  await page.getByRole('button', { name: 'Dock preview', exact: true }).click();
  const dock = page.locator('.run-preview-dock.is-right');
  await expect(dock).toBeVisible();
  await reachable();
  const toolbarY = (await camera.boundingBox())!.y;
  const guest = dock.locator('.run-guest-shell');
  await expect(guest).toBeVisible();
  expect(await dock.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(toolbarY);
  await capture('docked-preview');
  await run.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(guest).toBeVisible();
  expect(await menu.evaluate(el => {
    const b = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(run).toBeFocused();
  await camera.getByTitle('Reset zoom to 100%').click();
  await camera.getByTitle('Fit ' + first + ' (F)').click();
  await dock.getByRole('button', { name: 'Return to zone' }).click();
  await pickDropdown(picker, 'folder:' + second);
  await expect(controls).toHaveAccessibleName('Actions for ' + second);
  await expect(controls).toContainText(snapshot.sessions.filter(s => s.folder === second).length + ' sessions');
  const otherRun = controls.getByRole('button', { name: 'Run…' });
  await expect(otherRun.locator('circle')).toHaveCount(0);
  await otherRun.click();
  await page.getByRole('menu', { name: 'Run targets for ' + second }).getByRole('menuitem', { name: /Dashboard/ }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('sample-action')!))).toEqual([root(second), 'start', 'board']);
  const files = controls.getByRole('button', { name: 'Files in ' + second });
  await files.press('Enter');
  await expect(page.locator('.ex-root')).toHaveAttribute('title', root(second));
  await expect(files).toHaveAttribute('aria-pressed', 'true');
  await reachable();
  await files.click();
  await controls.getByRole('button', { name: 'New session in ' + second }).click();
  const dialog = page.getByRole('dialog', { name: 'New session' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Project', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // A wide chat dock plus the expanded drawer leaves only a narrow strip of canvas.
  await page.locator('.rail-row').filter({ hasText: 'Database visualization' }).first().click();
  await expect(page.locator('.chat-screen.is-panel')).toBeVisible();
  const sidebar = page.getByRole('button', { name: 'Toggle Sessions sidebar' });
  if (await sidebar.getAttribute('aria-expanded') === 'false') await sidebar.click();
  const more = camera.getByRole('button', { name: 'Actions for ' + second });
  await more.press('ArrowDown');
  await expect(otherRun).toBeFocused();
  await reachable();
  await capture('narrow-actions');
  await otherRun.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: /Dashboard/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(otherRun).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await page.getByRole('button', { name: 'Close chat', exact: true }).click();
  await page.getByRole('button', { name: 'Show all zones' }).click();
  await expect(controls).toHaveCount(0);
  await expect(camera.getByRole('button', { name: 'Arrange zones' })).toBeVisible();
  await expect(page.locator(`[data-zone-id="folder:${second}"] .zone-label .run-trigger`)).toHaveCount(1);
});
