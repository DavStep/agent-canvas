import { expect, test } from '@playwright/test';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import { session } from '../web/src/testSession.ts';
import type { WorkflowRequest, WorkflowRunView, WorkflowStepView } from '../shared/workflows.ts';
import { loadFixture, pinWorkflowMap } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('a release fork, review hold and join on the real project board, including reload and linked plans', async ({ page }) => {
  const now = Date.now(), s = demoSnapshot(now);
  const zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  Object.assign(zone, { x: 390, y: 60, path: '/fixture/garden-dashboard' });
  s.layout.zones = [zone];
  const step = (id: string, title: string, state: WorkflowStepView['state'], after: string[]): WorkflowStepView => ({
    id, title, state, index: 0, reason: state === 'review' ? 'Review the candidate in its chat, then choose Continue.' : '',
    after, node: 'chat-' + id, provider: 'codex', safety: 'auto', review: state === 'review', actions: state === 'review' ? ['approve'] : [],
  });
  const flow: WorkflowRunView = { id: 'release-fixture', workflowId: 'release', name: 'Release candidate', task: 'Prepare a synthetic candidate',
    folder: zone.path!, createdAt: now, by: 'owner', status: 'review', reason: 'Waiting for your look at the package',
    steps: [step('stage', 'Prepare candidate', 'done', []), step('verify', 'Verify tests', 'done', ['stage']),
      step('package', 'Review package', 'review', ['stage']), step('publish', 'Publish release', 'waiting', ['verify', 'package'])] };
  s.sessions = [...flow.steps.map(st => session({ id: st.node!, name: st.title, cwd: flow.folder, folder: zone.folder! })),
    session({ id: 'editor', name: 'Copy review', cwd: flow.folder, folder: zone.folder!, state: 'working' })];
  s.projectChats = { [flow.folder]: 'coordinator' };
  s.runs = [];
  s.plans = [{ title: 'Release notes', owner: 'coordinator', createdAt: now, updatedAt: now, steps: [
    { id: 'copy', title: 'Draft changelog', chat: 'editor' }, { id: 'proof', title: 'Proofread', set: 'pending' },
  ] }];
  s.workerAssignments = [{ id: 'request', origin: 'coordinator', worker: 'editor', at: now, outcome: 'pending', working: true }];
  const actions: WorkflowRequest[] = [];
  await page.exposeFunction('fixtureWorkflowAction', async (req: WorkflowRequest) => {
    actions.push(req);
    if (req.op === 'approve') {
      Object.assign(flow.steps[2]!, { state: 'done', actions: [], reason: '' });
      Object.assign(flow.steps[3]!, { state: 'working' });
      Object.assign(flow, { status: 'running', reason: 'Publishing release' });
      await page.evaluate(next => {
        sessionStorage.setItem('fixture-workflows', JSON.stringify(next));
        window.dispatchEvent(new CustomEvent('fixture-workflows', { detail: next }));
      }, { runs: [flow] });
    }
  });
  await page.addInitScript(() => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 60, y: 30, k: 1 })));
  await loadFixture(page, s, false, { runs: [flow] });
  await page.goto('http://board.test/');
  const tile = page.locator('[data-workflow-map="workflow:release-fixture"]');
  const plan = page.locator('[data-workflow-map^="plan:coordinator:"]');
  await expect(tile).toBeVisible();
  await tile.getByRole('button', { name: 'Show tasks' }).click();
  await expect(plan).toHaveCount(0);
  await expect(page.locator('[data-workflow-map^="assignments:"]')).toHaveCount(0);
  await expect(tile.locator('.wf-routes polyline[data-kind="prerequisite"]')).toHaveCount(4);
  await expect(tile.getByRole('button', { name: /^Review package: Review needed/ })).toBeVisible();
  const arrows = tile.locator('.wf-routes polyline');
  expect(await arrows.evaluateAll(es => es.map(e => [e.getAttribute('data-from'), e.getAttribute('data-to')]))).toEqual([
    ['step:stage','step:verify'], ['step:stage','step:package'], ['step:verify','step:publish'], ['step:package','step:publish'],
  ]);
  await expect(tile.locator('[data-step-id="package"] .plan-glyph')).toHaveAttribute('data-status', 'needs_you');
  const shot = async (file: string, element = tile.locator('xpath=ancestor::*[contains(@class,"wf-map-tile")][1]')) => {
    if (process.env.WORKFLOW_BOARD_SHOTS) await element.screenshot({ path: path.join(process.env.WORKFLOW_BOARD_SHOTS, file), animations: 'disabled' });
  };
  await page.evaluate(() => document.fonts.ready);
  await shot('board.png');
  if (process.env.WORKFLOW_BOARD_SHOTS) await page.screenshot({ path: path.join(process.env.WORKFLOW_BOARD_SHOTS, 'project-board.png'), animations: 'disabled' });
  await tile.getByRole('button', { name: 'Details' }).click();
  const dialog = page.getByRole('dialog', { name: 'Release candidate' });
  await expect(dialog).toContainText('After Verify tests · Review package');
  await shot('review.png', dialog);
  expect(actions).toEqual([]);
  await dialog.getByRole('button', { name: 'Continue: Review package' }).click();
  await expect(dialog.getByRole('button', { name: /^Publish release: Working/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await tile.getByRole('button', { name: 'Show tasks' }).click();
  await expect(tile.getByRole('button', { name: /^Publish release: Working/ })).toBeVisible();
  await expect(tile.locator('.wf-routes polyline[data-kind="prerequisite"]')).toHaveCount(4);
  await shot('resumed.png');
  await expect(plan).toHaveCount(0);
  await tile.getByRole('button', { name: /^Review package: Done/ }).click();
  await expect(page).toHaveURL(/chat-package/);
  expect(actions).toEqual([{ op: 'approve', run: flow.id, step: 'package' }]);
});

test('a direct project handoff shows its actual worker and opens that chat', async ({ page }) => {
  const s = demoSnapshot(Date.now());
  const zone = s.layout.zones.find(z => z.folder === 'garden-dashboard')!;
  Object.assign(zone, { x: 390, y: 60, path: '/fixture/garden-dashboard' });
  s.layout.zones = [zone]; s.runs = []; s.plans = [];
  s.projectChats = { [zone.path!]: 'coordinator' };
  s.sessions = [session({ id: 'build-worker', name: 'Candidate build', folder: zone.folder!, cwd: zone.path! })];
  s.workerAssignments = [{ id: 'fresh', origin: 'coordinator', worker: 'build-worker', at: s.generatedAt, outcome: 'permission', title: 'Prepare candidate' }];
  await page.addInitScript(() => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 60, y: 30, k: 1 })));
  pinWorkflowMap(s, 'history:' + zone.id);
  await loadFixture(page, s, false, { runs: [] });
  await page.goto('http://board.test/');
  await page.getByRole('button', { name: /Assignments and history/ }).click();
  await page.getByRole('button', { name: /Prepare candidate Needs you/ }).click();
  const map = page.getByRole('dialog', { name: 'Prepare candidate' });
  await expect(map).toContainText('Needs you');
  await expect(map.locator('[data-kind="prerequisite"]')).toHaveCount(0);
  await expect(map.locator('[data-kind="handoff"][data-from="origin"][data-to="step:fresh"]')).toHaveCount(1);
  if (process.env.WORKFLOW_BOARD_SHOTS) await map
    .screenshot({ path: path.join(process.env.WORKFLOW_BOARD_SHOTS, 'direct-handoff.png') });
  await map.getByRole('button', { name: /^Prepare candidate: Needs you/ }).click();
  await expect(page).toHaveURL(/build-worker/);
});

test('a recorded Idle Wizard release has one compact card and its two Discord posts stay distinct', async ({page}) => {
  const s = demoSnapshot(Date.now());
  const zone = s.layout.zones[0]!;
  Object.assign(zone, { path: '/fixture/idle-wizard', folder: 'idle-wizard', id: 'folder:idle-wizard', x: 400, y: 20 });
  s.layout.zones = [zone];
  s.sessions = [session({id:'release-worker', cwd:zone.path!, folder:'idle-wizard'})];
  s.scriptWorkflows = [{id:'production', chat:'release-worker', folder:zone.path!, at:1, status:'running', steps:[
    {title:'Post Discord start notice', state:'done'}, {title:'Push to GitHub', state:'done'},
    {title:'Promote Vercel deployment',state:'done'}, {title:'Post Discord completion changelog',state:'working'},
  ]}];
  await loadFixture(page,s,false,{runs:[]});
  await page.goto('http://board.test/');
  const card = page.locator('[data-workflow-map]');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Post Discord completion changelog');
  await expect(card.locator('.wf-task-graph')).toHaveCount(0);
  if (process.env.WORKFLOW_BOARD_SHOTS) await card.screenshot({path:path.join(process.env.WORKFLOW_BOARD_SHOTS,'idle-wizard.png')});
  await card.getByRole('button',{name:'Show tasks'}).click();
  await expect(card.locator('.plan-step')).toHaveCount(4);
  await expect(card.locator('.plan-step').filter({hasText:'Post Discord start notice'})).toHaveCount(1);
  s.scriptWorkflows[0]!.status = 'done'; s.scriptWorkflows[0]!.steps[3]!.state = 'done';
  await page.evaluate(snapshot => window.dispatchEvent(new CustomEvent('fixture-snapshot',{detail:snapshot})),s);
  await expect(page.getByRole('button',{name:'Workflow history 1 ↗'})).toBeVisible();
});
