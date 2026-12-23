import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { parseRun } from '../../electron/appUpdate.ts';
import { markSubmission } from '../../shared/operations.ts';
import { declaredOutcome } from '../../shared/outcome.ts';
import type { ChatItem } from '../../shared/chat.ts';
import { stepStatus, type BoardPlan } from '../../shared/plans.ts';
import { followActivation, updateLaunch } from '../agent/activation.ts';
import { WorkerResults, workerResult } from '../agent/workerResults.ts';
import { historicalActivation } from './legacyActivation.ts';
import { boardPlanViews, chatPlan } from '../../web/src/plans/boardPlans.ts';
import { define, type CanvasApi } from '../agent/tools.ts';
import { planTools } from './tools.ts';

const target = { version: '1.2.3', build: 14, revision: 'b'.repeat(40), sha256: 'a'.repeat(64) };
const id = 'aaaa1111-bbbb-4444-8888-000000000001';
const at = Date.now() - 10000;
const launch = { command: 'npm run update-app', at, output: 'Updating Agent canvas in the background; progress in log' };
const request = { ...launch, output: 'Agent canvas update id: ' + id + '\n' + launch.output };
const worker = 'codex:worker', origin = 'owner', key = 'run-install';
const plan: BoardPlan = { owner: origin, title: 'Ship', createdAt: at, updatedAt: at, steps: [
  { id: '6', title: 'Install and confirm the running build', chat: worker, queue: { id: key, after: ['review'], mode: 'all' } },
] };
const run = (phase: string) => parseRun(JSON.stringify({ phase, target, id, pid: 22, at: at + 2000 }))!;

it('follows one queued install through waiting and verified activation, even after reuse and two restarts', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'plan-update-'));
  try {
    const file = path.join(dir, 'results.json');
    const deps = { read: vi.fn(), post: vi.fn(), changed: vi.fn() };
    const command: ChatItem = { kind: 'tool', id: 'launch', tool: 'command', at, name: 'shell',
      status: 'done', target: request.command, output: request.output, exitCode: 0, diffs: [] };
    const prompt = (k: string): ChatItem => ({ kind: 'user', id: k, text: markSubmission('Install', k), at, images: [] });
    const final: ChatItem = { kind: 'assistant', final: true, id: 'f', text: 'Outcome: Changed · verified', at: at + 1000, streaming: false };
    const items = [prompt(key), command, final, prompt('other'), { ...final, id: 'later', text: 'Outcome: Changed · verified · installed v9.9.9' }];
    const result = workerResult({ items, turn: 'idle' }, key)!;
    expect(result.evidence?.activation?.id).toBe(id);
    expect(workerResult({ items, turn: 'idle' }, 'other')?.evidence?.activation).toBeUndefined();
    await writeFile(file, JSON.stringify({ deliveries: [{ ...result, key, worker, origin, at, sent: true, delivered: true, superseded: true }] }));
    const read = vi.fn(async () => target);
    let results = await WorkerResults.open(file, deps);
    const ctx = () => ({ plans: [plan], sessions: [], workerAssignments: results.assignments(), appVersion: target.version });
    const tool = planTools(define, { plans: () => ({ get: () => plan, context: ctx, put: vi.fn(), remove: vi.fn(), now: Date.now }),
      owner: () => origin, dispatch: 'create_chat' }).find(t => t.name === 'update_plan')!;
    await results.followUpdate(run('waiting'), true, read);
    expect(chatPlan(ctx(), origin)?.steps[0]).toMatchObject({ word: 'Waiting for sessions', status: 'active' });
    expect((await tool.handler({} as CanvasApi, {})).text).toContain('busy sessions');
    expect(read).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) {
      results = await WorkerResults.open(file, deps);
      await results.recover();
      await results.followUpdate(run('done'), false, read);
      const view = chatPlan(ctx(), origin);
      expect(view).toEqual(boardPlanViews(ctx(), Date.now()).get(origin));
      expect(view?.done).toBe(1);
      expect((await tool.handler({} as CanvasApi, {})).text).toContain('Installed v1.2.3');
    }
    expect(read).toHaveBeenCalledTimes(1);
    expect(deps.post).not.toHaveBeenCalled();
    expect(deps.changed).toHaveBeenCalledTimes(2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('keeps stale, duplicate and failed runs separate from the archive that actually launched', () => {
  const a = updateLaunch([request])!;
  expect(updateLaunch([request, request])?.phase).toBe('missing');
  const done = run('done');
  for (const diff of [{ version: '1.2.4' }, { build: 15 }, { revision: 'f'.repeat(40) }, { sha256: 'e'.repeat(64) }]) {
    expect(followActivation(a, done, false, { ...target, ...diff }, Date.now()).phase).toBe('mismatch');
  }
  for (const diff of [{ id: 'unrelated' }, { target: undefined }, { at: at - 4000 }]) {
    expect(followActivation(a, { ...done, ...diff }, false, target, at + 40000).phase).toBe('missing');
  }
  expect(followActivation(a, done, false, undefined, Date.now()).phase).toBe('missing');
  expect(followActivation(a, run('waiting'), false, target, Date.now()).phase).toBe('failed');
  for (const phase of ['failed', 'cancelled', 'refused', 'put-off']) {
    const activation = followActivation(a, run(phase), false, undefined, Date.now());
    const view = stepStatus(plan.steps[0]!, { sessions: [], appVersion: '9.0.0', workerAssignments: [{
      worker, origin, id: key, at, outcome: 'finished', evidence: { activation, completedAt: at,
        outcome: { kind: 'verified', declared: true, where: { at: 'installed', version: 'v1.2.3' } } },
    }] });
    expect(view.status).toBe('blocked');
    expect(view.detail).toMatch(/retry|again/i);
    expect(view.review).toBeUndefined();
  }
});

it('binds the independent legacy verifier to the launch, package and original thread', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'activation-'));
  try {
    const state = (phase: string) => JSON.stringify({ pid: 22, at, phase });
    const output = [state('waiting'), JSON.stringify(target) + 'next command', JSON.stringify({ verifier: 33, updater: 22, status: 'skip' }, null, 2)].join('\n');
    const log = [{ ...launch, output: launch.output + '\n' + state('building') }, { at, command: 'cat report', output }];
    const current = { ...target, pid: 44, openInode: 55 };
    const proof = { verifier: 33, updater: 22, at: new Date(at + 3000).toISOString(), status: 'pass', current };
    const read = () => historicalActivation(log, dir, at + 1000);
    await writeFile(path.join(dir, 'target.json'), JSON.stringify(target));
    expect((await read())?.phase).toBe('missing');
    for (const diff of [{ status: 'skip' }, { verifier: 32 }, { updater: 23 }, { at: new Date(at - 5000).toISOString() },
      { current: { ...current, openInode: null } }, { current: { ...current, build: 90 } }, { current: { ...current, sha256: 'c'.repeat(64) } }]) {
      await writeFile(path.join(dir, 'activation.json'), JSON.stringify({ ...proof, ...diff }));
      expect((await read())?.phase).toBe('missing');
    }
    await writeFile(path.join(dir, 'activation.json'), JSON.stringify(proof));
    expect((await read())?.phase).toBe('confirmed');
    expect((await historicalActivation([...log, log[0]!], dir, at + 1000))?.phase).toBe('missing');
    expect(await historicalActivation(log.slice(1), dir, at + 1000)).toBeUndefined();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('corrects only the negated declaration on its own old receipt and retains verification gates', async () => {
  const review = 'Outcome: Changed · verified · dev (abc, not installed or pushed)';
  expect(declaredOutcome(review)?.where).toBeUndefined();
  expect(declaredOutcome('Outcome: Changed · verified · reviewed installed v1.2.3')?.where).toBeUndefined();
  expect(declaredOutcome('Outcome: Changed · verified · released v1.2.3, not installed')?.where?.at).toBe('released');
  const results = new WorkerResults(null, ['review', 'install'].map(key => ({ key, worker, origin, sent: true, at,
    outcome: 'finished', evidence: { completedAt: at, outcome: { kind: 'unverified', declared: true, where: { at: 'installed', version: null } },
      report: { status: 'done', word: 'Installed', detail: 'Installed', checkPassed: false } } })), { read: vi.fn(), post: vi.fn() });
  await results.restoreDeclarations((o, w, k) => o === origin && w === worker && k === 'review' ? review : undefined);
  expect(results.assignments()[0]?.evidence?.report).toBeUndefined();
  expect(results.assignments()[0]?.evidence?.outcome.kind).toBe('unverified');
  expect(results.assignments()[1]?.evidence?.outcome.where?.at).toBe('installed');
});

it('rejects duplicated updater IDs across assignments and ignores quoted commands', async () => {
  expect(updateLaunch([{ ...request, command: 'echo npm run update-app' }])).toBeUndefined();
  expect(updateLaunch([{ ...request, command: "echo 'npm run update-app'" }])).toBeUndefined();
  const results = new WorkerResults(null, ['install', 'other'].map(key => ({ key, worker, origin, sent: true, at,
    outcome: 'finished', evidence: { completedAt: at, outcome: { kind: 'verified', declared: true },
      activation: updateLaunch([request]) } })), { read: vi.fn(), post: vi.fn() });
  const read = vi.fn(async () => target);
  await results.followUpdate(run('done'), false, read);
  expect(read).not.toHaveBeenCalled();
  expect(results.assignments().map(a => a.evidence?.activation?.phase)).toEqual(['missing', 'missing']);
});

it('keeps the tested target fixed and holds a direct assignment to all its own requirements', () => {
  const launch = updateLaunch([request])!;
  const waiting = followActivation(launch, run('waiting'), true, undefined, Date.now());
  const replacement = { ...target, build: 20 };
  expect(followActivation(waiting, { ...run('done'), target: replacement }, false, replacement, Date.now()).phase).toBe('mismatch');
  const expired = followActivation(waiting, run('put-off'), false, undefined, Date.now());
  expect(followActivation(expired, run('done'), false, target, Date.now())).toEqual(expired);
  const activation = followActivation(waiting, run('done'), false, target, Date.now());
  const evidence = { completedAt: at, activation, outcome: { kind: 'unverified' as const, declared: true } };
  const row = { id: key, worker, origin, at, outcome: 'finished' as const, evidence };
  const ctx = { sessions: [], workerAssignments: [row], appVersion: '1.2.4' };
  const step = { id: 's', chat: worker, assignmentId: key, title: 'Install the app' };
  expect(stepStatus(step, ctx, 0, origin).word).toBe('Installed v1.2.3');
  expect(stepStatus(step, ctx, 0, 'another').status).not.toBe('done');
  const later = { ...row, evidence: { ...evidence, completedAt: activation.at + 3000 } };
  expect(stepStatus(step, { ...ctx, workerAssignments: [later] }).status).toBe('blocked');
  expect(stepStatus({ ...step, title: 'Verify and install the app' }, ctx).word).toBe('Needs check');
  expect(stepStatus({ ...step, title: 'Release the app' }, ctx).status).not.toBe('done');
  expect(stepStatus({ ...step, title: 'Install a plugin' }, ctx).status).not.toBe('done');
  const branch = { ...evidence.outcome, where: { at: 'branch' as const, branch: 'dev' } };
  const review = { ...row, evidence: { completedAt: at, outcome: branch,
    report: { status: 'done' as const, word: 'Branch dev · not merged', detail: '', checkPassed: false } } };
  expect(stepStatus({ ...step, title: 'Review changes' }, { ...ctx, workerAssignments: [review] }).word).toBe('Done');
  expect(stepStatus({ ...step, title: 'Merge to main' }, { ...ctx, workerAssignments: [review] }).status).toBe('pending');
});
