import { expect, test } from '@playwright/test';
import { demoSnapshot } from '../server/demo.ts';
import type { WorkflowRunView } from '../shared/workflows.ts';
import { session } from '../web/src/testSession.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

test('Tidy packs a mixed saved zone, restores manual positions, and persists a later drop at natural size', async ({ page }) => {
  const now = Date.now();
  const snapshot = demoSnapshot(now);
  const zone = snapshot.layout.zones[0]!;
  const id = zone.id, folder = zone.folder!, cwd = '/fixture/' + folder;
  snapshot.layout.zones = [{ ...zone, path: cwd, x: 0, y: 0, size: { width: 1054, minHeight: 96 } }];
  const ids = ['project', 'worker', 'build', 'review', 'publish'];
  snapshot.sessions = ids.map((id, i) => session({ id, name: id, folder, cwd, stateSince: now - i,
    chatKind: id === 'build' ? 'infra' : 'task' }));
  snapshot.projectChats = { [cwd]: 'project' };
  const legacy = { left: 40, top: 840, width: 276, height: 620 };
  snapshot.layout.slots = { [id]: { columns: [ids], earlier: [], frames: { worker: legacy } } };
  snapshot.layout.notes = [{ id: 'note:11223344', title: 'Report', text: 'Review results', place: { zone: id, col: 0, left: 0, top: 160 },
    height: 600, width: 312, fixedSize: true, hueIndex: 6 }];
  // Active multi-step runs get automatic tiles. Linked checklists stay on their chat cards.
  const runs = [['worker', 'build'], ['review', 'publish']].map((nodes, i): WorkflowRunView => ({
    id: 'layout-' + i, workflowId: 'layout', name: 'Layout ' + i, task: 'Update the layout',
    folder: cwd, createdAt: now, by: 'owner', status: 'running', reason: '',
    steps: nodes.map((node, index) => ({ id: node, title: node, node, index, state: index ? 'working' : 'done',
      after: nodes.slice(0, index), reason: '', provider: 'claude', safety: 'auto', review: false, actions: [] })),
  }));
  await page.addInitScript(id => {
    localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 420, y: 80, k: .3 }));
    localStorage.setItem('agent-canvas.conversation-order', JSON.stringify({ manualZones: [id] }));
  }, id);
  await loadFixture(page, snapshot, true, { runs });
  await page.goto('http://board.test/');
  const zoneEl = page.locator('.zone').first();
  const worker = zoneEl.locator('[data-card-id="worker"]');
  const tidy = zoneEl.getByRole('button', { name: 'Tidy ' + zone.name });
  const frames = () => zoneEl.locator(':scope > .cards').evaluate(area => {
    const items = Array.from(area.querySelectorAll<HTMLElement>('.col > .card, :scope > .board-item-tile'), el => {
      const x = el.dataset.left !== undefined ? +el.dataset.left : el.offsetLeft;
      const y = el.dataset.top !== undefined ? +el.dataset.top : el.offsetTop;
      return { id: el.dataset.cardId ?? el.firstElementChild?.getAttribute('data-item-id') ??
          el.querySelector<HTMLElement>('[data-workflow-map]')?.dataset.workflowMap ?? el.innerText,
        x, y, w: el.offsetWidth, h: el.offsetHeight };
    });
    return items.sort((a, b) => a.id.localeCompare(b.id));
  });
  await expect(zoneEl.locator('.wf-map-tile')).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  const old = await frames();
  expect(old.map(f => f.id)).toEqual(expect.arrayContaining(runs.map(run => 'workflow:' + run.id)));
  expect(old.find(f => f.id === 'worker')).toMatchObject({ x: 40, y: 840 });
  await tidy.click();
  const undo = page.locator('.undo-toast').getByRole('button', { name: /Undo/ });
  await expect(undo).toBeVisible();
  const packed = await frames();
  const card = packed.find(f => f.id === 'worker')!;
  expect(card.w).toBe(232);
  expect(card.h).toBeLessThan(legacy.height);
  expect(card.h).toBe(old.find(f => f.id === 'worker')!.h);
  expect(card.y).toBeLessThan(840);
  expect(packed.map(f => f.id)).toEqual(old.map(f => f.id));
  for (const [i, a] of packed.entries()) {
    expect(a.x + a.w).toBeLessThanOrEqual(1022);
    for (const b of packed.slice(i + 1)) {
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  }
  await undo.click();
  await expect.poll(frames).toEqual(old);
  await tidy.click();
  await tidy.click();
  await expect.poll(frames).toEqual(packed);
  await page.reload();
  await expect.poll(frames).toEqual(packed);

  const area = (await zoneEl.locator(':scope > .cards').boundingBox())!;
  const from = (await worker.boundingBox())!;
  const gripX = 12, gripY = 8;
  await page.mouse.move(from.x + gripX, from.y + gripY);
  await page.mouse.down();
  await page.mouse.move(area.x + 710 * .3 + gripX, area.y + 520 * .3 + gripY, { steps: 10 });
  const marker = zoneEl.locator('.board-item-slot');
  await expect(marker).toBeVisible();
  const drop = await marker.evaluate(el => ({ x: Number(el.getAttribute('data-left')), y: Number(el.getAttribute('data-top')) }));
  await page.mouse.up();
  const workerFrame = () => frames().then(list => list.find(f => f.id === 'worker'));
  await expect.poll(workerFrame).toMatchObject(drop);
  await expect(zoneEl.locator('[data-resize-card]')).toHaveCount(0);
  await page.reload();
  await expect.poll(workerFrame).toMatchObject({ ...drop, w: 232, h: card.h });
});
