import { expect, test } from '@playwright/test';
import { demoSnapshot } from '../server/demo.ts';
import { session } from '../web/src/testSession.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

for (const zoom of [1, 0.75]) test('ordinary release, parallel work, standalone gathering and history at ' + zoom, async ({ page }) => {
  const s = demoSnapshot(Date.now()), zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  Object.assign(zone, { path: '/fixture/garden-dashboard', x: 10, y: 10, size: { width: zoom === 1 ? 960 : 368, minHeight: 200 } });
  s.layout.zones = [zone]; s.runs = []; s.plans = [];
  s.sessions = ['worker', 'audit', 'gather'].map(id => session({ id, cwd: zone.path!, folder: zone.folder! }));
  s.projectChats = { [zone.path!]: 'coordinator' };
  const release = { id: 'release-request', chat: 'coordinator', title: 'Release the update' };
  s.operationRequests = [{ id: 'gather-only', chat: 'gather', title: 'Gather player feedback', at: 5,
    state: 'active', word: 'Working', activity: 'Collecting survey responses' }];
  s.workerAssignments = Array.from({ length: 49 }, (_, i) => ({
    id: 'old-' + i, origin: 'coordinator', worker: 'worker', at: i, title: 'Earlier request ' + i,
    outcome: i < 29 ? 'finished' as const : 'unknown' as const,
  }));
  s.workerAssignments.push({ id: 'publish', operation: release, origin: release.chat, worker: 'worker', at: 55, title: 'Release candidate',
    outcome: 'pending', working: true, activity: 'Gathering build checks' });
  await page.addInitScript(k => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 370, y: 30, k })), zoom);
  await loadFixture(page, s, false, { runs: [] }); await page.goto('http://board.test/');
  const op = page.locator('[data-workflow-map="request:release-request"]');
  await expect(op).toContainText('Gathering build checks');
  await expect(page.getByRole('heading', { name: 'Gather player feedback' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Operation history 49/ })).toBeVisible();
  const element = await op.elementHandle();
  s.workerAssignments.at(-1)!.activity = 'Releasing the signed build';
  s.workerAssignments.push({ id: 'verify', operation: release, origin: release.chat, worker: 'audit', at: 56, title: 'Verify distribution',
    outcome: 'pending', working: true, activity: 'Checking public endpoints' });
  const publish = () => page.evaluate(snapshot => window.dispatchEvent(new CustomEvent('fixture-snapshot', { detail: snapshot })), s);
  await publish();
  await expect(op).toContainText('Releasing the signed build'); await expect(op).toContainText('Checking public endpoints');
  expect(await element!.evaluate(el => el.isConnected)).toBe(true);
  await op.getByRole('button', { name: 'Show tasks' }).click();
  await expect(op.locator('.wf-routes [data-kind="handoff"]')).toHaveCount(2);
  await op.getByRole('button', { name: 'Details' }).focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: release.title });
  await expect(dialog.locator('.wf-routes [data-kind="handoff"]')).toHaveCount(2);
  await expect.poll(() => dialog.locator('.wf-graph-scroll').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  s.workerAssignments.at(-1)!.outcome = 'permission'; delete s.workerAssignments.at(-1)!.activity;
  await publish(); await expect(dialog.getByRole('button', { name: /^Verify distribution: Needs you/ })).toBeVisible();
  await dialog.getByRole('button', { name: /^Verify distribution:/ }).click();
  await expect(page).toHaveURL(/audit/);
});

test('retry in a combined request targets the failed queue attempt and keeps the operation on the board', async ({page}) => {
  const s = demoSnapshot(Date.now()), zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  Object.assign(zone, { x: 400, y: 20, path: '/fixture/garden-dashboard' }); s.layout.zones = [zone]; s.sessions = [];
  s.projectChats = { [zone.path!]: 'coordinator' };
  const operation = { id: 'message', chat: 'coordinator', title: 'Prepare a release' };
  s.plans = [{ owner: operation.chat, operation, steps: [{ id: '1', title: 'Prepare candidate', set: 'done' }], title: 'Prepare a release', createdAt: 1, updatedAt: 2 }];
  s.runs = [{ id: 'queue-verify', operation, returnTo: operation.chat, by: 'orchestrator', node: 'plan:queue-verify', folder: zone.folder!,
    target: { kind: 'new', cwd: zone.path!, title: 'Verify signed build', provider: 'codex', effort: null, model: null, mode: null },
    edges: [], mode: 'all', prompt: 'Verify signed build', handOff: false, createdAt: 2, status: 'blocked', reason: 'Runner unavailable',
    failure: { attempt: 3, canRetry: true, canDismiss: false, reset: false, continued: false } }];
  const actions: unknown[] = [];
  await page.exposeFunction('recordRetry', (op: unknown) => { actions.push(op); });
  await loadFixture(page, s, false, { runs: [] });
  await page.goto('http://board.test/');
  await page.evaluate(() => Object.assign(window.canvas!, { runOp: (op: unknown) => (window as unknown as {recordRetry(op:unknown):Promise<void>}).recordRetry(op) }));
  const card = page.locator('[data-workflow-map="request:message"]');
  await expect(card).toContainText('Runner unavailable');
  await card.getByRole('button', { name: 'Details' }).focus(); await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Retry assignment' }).click();
  expect(actions).toEqual([{ type: 'retryRun', id: 'queue-verify', attempt: 3 }]);
  Object.assign(s.runs[0]!, { status: 'starting', failure: undefined, reason: 'Starting worker' });
  await page.evaluate(snapshot => window.dispatchEvent(new CustomEvent('fixture-snapshot', {detail:snapshot})), s);
  await expect(page.getByRole('button', { name: 'Retry assignment' })).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(card).toContainText('Starting worker');
});

test('only main actions get standalone operation cards on a mixed project board', async ({ page }) => {
  const s = demoSnapshot(Date.now()), zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  Object.assign(zone, { path: '/fixture/garden-dashboard', x: 10, y: 10, size: { width: 980, minHeight: 200 } });
  s.layout.zones = [zone]; s.runs = []; s.plans = []; s.sessions = [];
  s.projectChats = { [zone.path!]: 'coordinator' };
  const root = { chat: 'coordinator', at: 10, state: 'active' as const, word: 'Working' };
  s.operationRequests = [
    { ...root, id: 'ci', title: 'Start GitHub CI/CD', activity: 'Dispatching the build workflow' },
    { ...root, id: 'post', title: 'Start Discord posting', activity: 'Publishing the announcement' },
    { ...root, id: 'inspect', title: 'Read GitHub CI/CD logs' },
    { ...root, id: 'draft', title: 'Draft a Discord post' },
  ];
  s.workerAssignments = [{ id: 'check', origin: root.chat, worker: 'worker', at: 12, outcome: 'permission', title: 'Read build logs',
    operation: s.operationRequests[2] }];
  await page.addInitScript(() => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 370, y: 30, k: 1 })));
  await loadFixture(page, s, false, { runs: [] }); await page.goto('http://board.test/');
  const cards = page.locator('[data-workflow-map^="request:"]');
  await expect(cards.locator('h3')).toHaveText(['Start GitHub CI/CD', 'Start Discord posting']);
  if (process.env.MAIN_ACTION_SHOT) {
    await page.screenshot({ path: process.env.MAIN_ACTION_SHOT, animations: 'disabled',
      clip: { x: 440, y: 40, width: 965, height: 378 } });
  }
  const ci = cards.first(), original = await ci.elementHandle();
  s.operationRequests[0]!.activity = 'Waiting for the build result';
  s.operationRequests[3]!.state = 'blocked';
  await page.evaluate(snapshot => window.dispatchEvent(new CustomEvent('fixture-snapshot', { detail: snapshot })), s);
  await expect(ci).toContainText('Waiting for the build result');
  expect(await original!.evaluate(node => node.isConnected)).toBe(true);
  await expect(cards).toHaveCount(2);
  await page.reload();
  await expect(cards.locator('h3')).toHaveText(['Start GitHub CI/CD', 'Start Discord posting']);
  await page.getByRole('button', {name: /Assignments and history/}).click();
  await expect(page.getByRole('dialog').getByRole('button', {name: /Read GitHub CI\/CD logs/})).toBeVisible();
});
