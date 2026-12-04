import { expect, test, type Locator } from '@playwright/test';
import { demoSnapshot } from '../server/demo.ts';
import { session } from '../web/src/testSession.ts';
import type { BoardPlan } from '../shared/plans.ts';
import { loadFixture, pinWorkflowMap } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });
for (const compact of [false, true]) test('six task boxes match their orchestrator at ' + (compact ? 'compact' : 'full') + ' width', async ({ page }) => {
  const now = Date.now(), s = demoSnapshot(now);
  const zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  Object.assign(zone, { x: 0, y: 0, path: '/fixture/garden-dashboard', ...(compact && { size: { width: 366, minHeight: 200 } }) });
  s.layout.zones = [zone];
  const plan: BoardPlan = { owner: 'coordinator', title: 'Ship board changes', createdAt: now - 1000, updatedAt: now, steps: [
    'Fix board panning', 'Finish the indicator', 'Publish the release', 'Install the release and verify the running app',
    'Show workflow steps', 'Build editable boards with connected text, images and video',
  ].map((title, i) => ({ id: String(i + 1), title, chat: 'worker-' + i, linkedAt: now - 500,
    queue: i === 2 ? { id: 'run-release', after: ['worker-0','worker-1'], mode: 'all' } :
      i === 3 ? { id: 'run-install', after: ['plan:run-release'], mode: 'all' } : undefined })) };
  s.workerAssignments = [0,4,5].map(i => ({ id: 'direct-' + i, worker: plan.steps[i]!.chat!, origin: plan.owner, at: now, outcome: 'finished' }));
  s.plans = [plan]; s.runs = []; s.projectChats = { [zone.path!]: plan.owner };
  s.sessions = plan.steps.map((st, i) => session({ id: st.chat!, folder: zone.folder!, cwd: zone.path!, stateSince: now + 1000, lastPromptAt: now,
    name: st.title, chatKind: i === 2 || i === 3 ? 'infra' : 'task', outcome: { kind: 'verified', declared: true, ...(i === 2 && { where: { at: 'released', version: 'v0.3.0' } }) } }));
  pinWorkflowMap(s, 'plan:' + plan.owner + ':' + plan.createdAt, compact ? 330 : 560);
  await loadFixture(page, s, false, { runs: [] });
  await page.goto('http://board.test/');
  const map = page.locator('[data-workflow-map^="plan:"]');
  const tasks = map.locator('ol > .plan-step');
  await expect(tasks).toHaveCount(6);
  const edges = map.locator('.wf-routes polyline');
  expect(await edges.evaluateAll(es => es.map(e => [e.getAttribute('data-kind'),e.getAttribute('data-from'),e.getAttribute('data-to')]))).toEqual([
    ['handoff','origin','step:1'], ['prerequisite','step:1','step:3'], ['prerequisite','step:2','step:3'],
    ['prerequisite','step:3','step:4'], ['handoff','origin','step:5'], ['handoff','origin','step:6'],
  ]);
  await expect(tasks.nth(2)).toContainText('Released v0.3.0');
  await expect(tasks.nth(3)).toContainText('Needs check');
  const ink = (row: Locator) => row.locator('.plan-glyph').evaluate(svg => [...svg.children].map(c =>
    [c.outerHTML, getComputedStyle(c).fill, getComputedStyle(c).stroke, getComputedStyle(c).strokeWidth]));
  const operations = tasks.filter({ has: page.locator('.infra-line') });
  await expect(operations).toHaveCount(2);
  await expect(operations.first().locator('.mx')).toHaveAttribute('data-state', 'done');
  await expect(operations.last().locator('.mx')).toHaveAttribute('data-state', 'needs');
  expect(await operations.first().evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual([172, 44]);
  expect(await tasks.first().evaluate((el: HTMLElement) => el.offsetHeight)).toBeGreaterThan(44);
  for (const id of ['5','6']) {
    expect(await ink(map.locator('[data-step-id="' + id + '"]'))).toEqual(await ink(page.locator('.orch-plan [data-step-id="' + id + '"]')));
  }
  const scroll = map.locator('.wf-graph-scroll');
  expect(await scroll.evaluate(el => [el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight])).toEqual([0,0]);
  const geometry = () => map.evaluate(el => {
    const nodes = [...el.querySelectorAll<HTMLElement>('.plan-step')];
    const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const overlaps = nodes.some((a, i) => nodes.slice(i + 1).some(b => overlap(a.getBoundingClientRect(), b.getBoundingClientRect())));
    const tile = el.closest('[data-note-id]')!.getBoundingClientRect();
    const obscured = [...el.closest('.zone')!.querySelectorAll('.card')].some(c => overlap(tile, c.getBoundingClientRect()));
    const attached = [...el.querySelectorAll<SVGPolylineElement>('polyline')].every(line => {
      const step = nodes.find(n => 'step:' + n.dataset.stepId === line.dataset.to)!;
      const end = line.points.getItem(line.points.length - 1);
      const { left, top, width, height } = step.style;
      const x = parseFloat(left), y = parseFloat(top), right = x + parseFloat(width), bottom = y + parseFloat(height);
      if (step.dataset.chatKind === 'infra') {
        const radius = parseFloat(height) / 2;
        const cx = Math.max(x + radius, Math.min(end.x, right - radius));
        return Math.abs(Math.hypot(end.x - cx, end.y - y - radius) - radius) < .01;
      }
      return end.x >= x - .01 && end.x <= right + .01 && end.y >= y - .01 && end.y <= bottom + .01 &&
        Math.min(Math.abs(end.x-x), Math.abs(end.x-right), Math.abs(end.y-y), Math.abs(end.y-bottom)) < .01;
    });
    return { overlaps, obscured, attached };
  });
  await expect.poll(geometry).toEqual({ overlaps: false, obscured: false, attached: true });
  const box = await map.boundingBox();
  if (compact) expect(box!.width).toBeLessThan(350);
  const row = operations.last().getByRole('button');
  await row.focus(); await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/worker-3/);
});

test('a long assignment history scrolls inside the board and keyboard access reaches its last task', async ({ page }) => {
  const s = demoSnapshot(Date.now()), zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  zone.path = '/fixture/garden-dashboard'; s.layout.zones = [zone];
  s.projectChats = { [zone.path]: 'origin' }; s.runs = []; s.plans = [];
  s.sessions = [session({ id: 'worker', name: 'Build worker', cwd: zone.path, folder: zone.folder! })];
  s.workerAssignments = Array.from({ length: 36 }, (_, i) => ({ id: 'turn-' + i, origin: 'origin', worker: 'worker',
    at: s.generatedAt + i, title: 'Build candidate ' + i, outcome: 'finished' }));
  pinWorkflowMap(s, 'history:' + zone.id);
  await loadFixture(page, s, false, { runs: [] });
  await page.goto('http://board.test/');
  const history = page.getByRole('button', { name: /Operation history/ });
  await history.click();
  const list = page.getByRole('dialog', { name: 'Operation history' });
  const rows = list.locator('li button');
  await expect(rows).toHaveCount(36);
  await rows.last().focus(); await page.keyboard.press('Enter');
  const detail = page.getByRole('dialog', { name: 'Build candidate 0' });
  await detail.locator('.plan-step button').focus(); await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/worker/);
});
