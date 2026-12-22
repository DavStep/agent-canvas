import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { planPhase, type BoardPlan } from '../../shared/plans.ts';
import { cardStateKey } from '../../web/src/cardState.ts';
import { railGroups } from '../../web/src/chat/Rail.tsx';
import { boardPlanViews, chatPlan, reviewedSessions, reviewSteps } from '../../web/src/plans/boardPlans.ts';
import { reviewFixture } from '../../web/src/plans/reviewFixture.ts';
import { define, type CanvasApi } from '../agent/tools.ts';
import { evaluate } from '../runs/evaluate.ts';
import { matchesReview } from '../../shared/planReview.ts';
import { OwnerChecks } from './ownerChecks.ts';
import { planTools, type PlansApi } from './tools.ts';

async function setup(file: string | null = null) {
  const { plan, worker, receipt, sessions } = reviewFixture();
  const parent: BoardPlan = { owner: 'parent', title: 'Prepare studio', createdAt: 500, updatedAt: 500,
    steps: [{ id: '1', chat: 'orch', linkedAt: 1000, title: 'Prepare tools' }] };
  const plans = [plan, parent];
  let checks = await OwnerChecks.load(file);
  const context = () => ({ plans: checks.attach(plans), workerAssignments: [receipt], sessions });
  const api: PlansApi = { context, get: owner => plans.find(p => p.owner === owner), now: Date.now,
    put: () => { throw new Error('unexpected plan write'); }, remove: () => false };
  const tool = planTools(define, { plans: () => api, owner: () => 'orch', dispatch: 'create_chat' }).find(t => t.name === 'update_plan')!;
  const read = () => tool.handler({} as CanvasApi, {});
  const view = (owner = 'orch') => chatPlan(context(), owner)!;
  const action = () => view().steps[0]!.review!;
  const save = (request = action(), busy = () => false) => checks.change(request, context, busy);
  return { plan, receipt, worker, context, read, view, action, save, reload: async () => { checks = await OwnerChecks.load(file); } };
}

it('accepts just the reviewed step, projects into its parent, board, rail and update_plan, persists and undoes', async ({ onTestFinished }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'checks.json');
  const h = await setup(file);
  const original = structuredClone(h.context());
  const worker = () => reviewedSessions([h.worker], reviewSteps(h.context()))[0]!;
  expect(h.view().steps.map(s => s.word)).toEqual(['Needs check', 'Done']);
  expect(h.view('parent').done).toBe(0);
  expect(railGroups([worker()])[0]?.key).toBe('unchecked');
  expect(fs.existsSync(file)).toBe(false);
  const action = h.action();
  await h.save(action);
  for (const reload of [false, true]) {
    if (reload) await h.reload();
    expect(h.view().steps.map(s => s.word)).toEqual(['Checked by you', 'Done']);
    expect(h.view().done).toBe(2);
    expect(h.view('parent').done).toBe(1);
    expect(boardPlanViews(h.context(), Date.now()).get('orch')).toEqual(h.view());
    expect(planPhase(h.view(), Date.now() + 61_000, Date.now()).phase).toBe('gone');
    expect((await h.read()).text).toMatch(/2 of 2 done.*Checked by you.*Changed · unverified/s);
    expect(cardStateKey(worker(), Date.now())).toBe('done');
    expect(railGroups([worker()])[0]?.key).toBe('done');
    expect(h.context().workerAssignments).toEqual(original.workerAssignments);
    expect(h.plan).toEqual(original.plans[0]);
    expect(h.context().sessions).toEqual(original.sessions);
  }
  expect(fs.readFileSync(file, 'utf8')).not.toContain(h.worker.lastAnswer);
  await expect(h.save(action)).rejects.toThrow('changed');
  await h.save();
  await h.reload();
  expect(h.view().done).toBe(1);
  expect(h.view('parent').done).toBe(0);
  expect((await h.read()).text).toContain('Needs check');
  expect(railGroups([worker()])[0]?.key).toBe('unchecked');
});

it('rejects stale clicks and never transfers an acknowledgement to another result, plan, or retry', async () => {
  for (const mutate of [
    (h: H) => h.worker.lastAnswer = 'A different answer',
    (h: H) => h.worker.providerTurnId = 'next',
    (h: H) => h.plan.createdAt++,
    (h: H) => h.plan.steps[0]!.title = 'Verify something else',
    (h: H) => h.plan.steps[0]!.linkedAt!++,
    (h: H) => h.receipt.attemptId = 'retry',
  ]) {
    const h = await setup();
    const old = h.action();
    await h.save();
    const undo = h.action();
    mutate(h);
    expect(h.view().done).toBe(1);
    await expect(h.save(undo)).rejects.toThrow('changed');
    await expect(h.save(old)).rejects.toThrow('changed');
  }
});
type H = Awaited<ReturnType<typeof setup>>;

it('validates assignment, attempt and worker independently, preserving historical evidence on reuse', async () => {
  const h = await setup();
  h.plan.steps[0]!.assignmentId = h.receipt.id;
  const original = h.action();
  await expect(h.save({ ...original, step: '2' })).rejects.toThrow('changed');
  await expect(h.save({ ...original, owner: 'parent' })).rejects.toThrow('changed');
  await h.save();
  h.receipt.superseded = true;
  h.worker.lastPromptAt = 30000;
  expect(h.action()).toBeUndefined();
  expect(h.view().done).toBe(2);
  expect(reviewSteps(h.context()).size).toBe(0);
  delete h.receipt.superseded;
  h.receipt.attemptId = 'retry';
  h.receipt.at = 30000;
  h.receipt.evidence!.completedAt = 40000;
  expect(h.view().done).toBe(1);
  await expect(h.save(original)).rejects.toThrow('changed');
});

it('never offers to clear a question, active work, stop, failure, blocked state or missing delivery', async () => {
  for (const patch of [
    { state: 'working' }, { need: 'permission' }, { need: 'question' }, { need: 'terminal' }, { stopped: true },
    { rawStatus: 'failed' }, { askedInAnswer: true }, { lastAnswer: 'Proceed?' }, { lastAnswer: 'Tests failed' },
    { outcome: { kind: 'blocked', declared: true } }, { lastPromptAt: 30000 },
  ]) {
    const h = await setup();
    const action = h.action();
    Object.assign(h.worker, patch);
    expect(h.action(), JSON.stringify(patch)).toBeUndefined();
    await expect(h.save(action)).rejects.toThrow('changed');
  }
  for (const outcome of ['permission', 'pending', 'blocked', 'interrupted', 'stopped', 'unknown'] as const) {
    const h = await setup();
    h.receipt.outcome = outcome;
    expect(h.action()).toBeUndefined();
  }
  const h = await setup();
  for (const title of ['Install it', 'Release it', 'Merge to main']) {
    h.plan.steps[0]!.title = title;
    expect(h.action()).toBeUndefined();
  }
});

it('serializes double clicks, rolls back if work starts during save and never reports a failed write as Done', async ({ onTestFinished }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'checks.json');
  const h = await setup(file);
  let count = 0;
  await expect(h.save(h.action(), () => ++count > 1)).rejects.toThrow('changed');
  await h.reload();
  expect(h.view().done).toBe(1);
  const both = await Promise.allSettled([h.save(), h.save()]);
  expect(both.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
  await h.save();
  fs.mkdirSync(file + '.tmp-' + process.pid);
  await expect(h.save()).rejects.toThrow();
  expect(h.view().done).toBe(1);
  await h.reload();
  expect(h.view().done).toBe(1);
});

it('does not release a queued worker even if the scheduler receives a display snapshot', async () => {
  const h = await setup();
  h.plan.steps[0]!.assignmentId = h.receipt.id;
  const queue = { id: 'downstream', after: ['worker'], mode: 'all' as const };
  h.plan.steps[1] = { id: '2', title: 'Next job', chat: 'plan:downstream', queue };
  const ready = () => evaluate({ linkedPlans: h.context(), sessions: h.context().sessions, maxRunning: {}, now: 60000,
    runs: [{ ...queue, state: 'waiting', target: { kind: 'session', id: 'orch' }, returnTo: 'orch', by: 'agent',
      prompt: 'Next job', createdAt: 5000, handOff: false }] }).ready;
  expect(ready()).toEqual([]);
  await h.save();
  expect(h.view().steps[0]?.word).toBe('Checked by you');
  expect(ready()).toEqual([]);
  h.receipt.evidence!.outcome.kind = 'verified';
  expect(ready()).toEqual(['downstream']);
  expect(h.view().steps[0]?.word).toBe('Done');
  expect(h.action()).toBeUndefined();
});

it('rejects a new transcript ahead of the snapshot and ignores injected owner checks', async () => {
  const h = await setup();
  h.plan.steps[0]!.assignmentId = h.receipt.id;
  const action = h.action();
  h.plan.ownerChecks = [{ owner: 'orch', step: '1', at: 30000, result: action.result }];
  expect(h.view().done).toBe(1);
  const prompt = { kind: 'user', id: 'u', at: 3000, text: h.worker.lastPrompt!, images: [] } as const;
  const answer = { kind: 'assistant', id: 'a', at: 18000, text: h.worker.lastAnswer!, providerTurnId: 'turn', streaming: false } as const;
  expect(matchesReview(action, [{ ...prompt, images: [] }, answer])).toBe(true);
  expect(matchesReview(action, [{ ...prompt, images: [], text: '<!-- canvas-result other -->' }, answer])).toBe(false);
  expect(matchesReview(action, [{ ...answer, providerTurnId: 'next' }])).toBe(false);
  expect(matchesReview(action, [{ ...answer, streaming: true }])).toBe(false);
  h.worker.providerTurnId = 'next';
  await expect(h.save(action)).rejects.toThrow('changed');
});
