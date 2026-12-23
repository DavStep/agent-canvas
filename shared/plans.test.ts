import { describe, expect, it } from 'vitest';
import { session } from '../web/src/testSession.ts';
import type { RunView } from './runs.ts';
import { compareVersions, nextStepId, PLAN_FOLD_MS, PLAN_HIDE_MS, planPhase, planText, planView, rollup, stepNeeds, stepStatus, type BoardPlan, type PlanContext } from './plans.ts';

const run = (patch: Partial<RunView> & { id: string }): RunView => ({
  target: { kind: 'new', cwd: '/w', provider: 'claude', model: null, effort: null, mode: null, title: 'T' },
  node: `plan:${patch.id}`, folder: 'w', edges: [], mode: 'all', prompt: '', handOff: false, by: 'orchestrator',
  createdAt: 0, status: 'waiting', reason: 'Waiting for Build', ...patch,
});

const ctx = (patch: Partial<PlanContext> = {}): PlanContext => ({ sessions: [], runs: [], plans: [], ...patch });

describe('stepStatus', () => {
  it('takes the agent\'s word only for a step no chat carries', () => {
    expect(stepStatus({ id: '1', title: 'Report', set: 'done' }, ctx()).status).toBe('done');
    expect(stepStatus({ id: '1', title: 'Report' }, ctx()).status).toBe('pending');
    // A linked step ignores a claimed done: its chat has not run since it was linked.
    const s = session({ id: 'w1', state: 'idle', stateSince: 100 });
    expect(stepStatus({ id: '1', title: 'Build', chat: 'w1', linkedAt: 200, set: 'done' }, ctx({ sessions: [s] })).status).toBe('pending');
  });

  it('follows the chat: working, needs you, interrupted, finished', () => {
    const step = { id: '1', title: 'Build', chat: 'w1', linkedAt: 100 };
    const read = (patch: Parameters<typeof session>[0]) => stepStatus(step, ctx({ sessions: [session(patch)] }));
    expect(read({ id: 'w1', state: 'working', stateSince: 150 })).toMatchObject({ status: 'active', chat: 'w1' });
    expect(read({ id: 'w1', state: 'needs_you', need: 'permission', stateSince: 150 })).toMatchObject({ status: 'needs_you', word: 'Needs approval' });
    expect(read({ id: 'w1', state: 'needs_you', need: 'interrupted', stateSince: 150, interruption: { kind: 'limit', reason: 'x', at: 150, resetsAt: null } })).toMatchObject({ status: 'failed', detail: 'Usage limit: continue or abort it in its chat' });
    expect(read({ id: 'w1', state: 'needs_you', need: 'reply', stateSince: 150, outcome: { kind: 'verified', declared: true, where: { at: 'main' } } }))
      .toMatchObject({ status: 'done', detail: 'Changed · verified · Merged to main' });
    expect(read({ id: 'w1', state: 'idle', stateSince: 150, outcome: { kind: 'blocked', declared: true } }).status).toBe('blocked');
    // A message queued behind a turn that is not the step's: that turn ending is not the step done.
    expect(read({ id: 'w1', state: 'working', stateSince: 90, lastPromptAt: -5_000 })).toMatchObject({ status: 'pending', word: 'Queued' });
    expect(read({ id: 'w1', state: 'idle', stateSince: 150, lastPromptAt: -5_000 }).status).toBe('pending');
    expect(read({ id: 'w1', state: 'idle', stateSince: 150, lastPromptAt: 120 }).status).toBe('done');
    // Idle since before the work was handed over: not started.
    expect(read({ id: 'w1', state: 'idle', stateSince: 50 }).status).toBe('pending');
  });

  it('reads a queued chat from its run, then from the chat it started', () => {
    const step = { id: '1', title: 'Install', chat: 'plan:run-a', linkedAt: 100 };
    expect(stepStatus(step, ctx({ runs: [run({ id: 'run-a' })] }))).toMatchObject({ status: 'pending', word: 'Waiting', detail: 'Waiting for Build' });
    expect(stepStatus(step, ctx({ runs: [run({ id: 'run-a', status: 'blocked', reason: 'Blocked: Build was interrupted' })] })).status).toBe('blocked');
    const started = run({ id: 'run-a', status: 'started', startedId: 'w9' });
    expect(stepStatus(step, ctx({ runs: [started], sessions: [session({ id: 'w9', state: 'working', stateSince: 300 })] }))).toMatchObject({ status: 'active', chat: 'w9' });
    expect(stepStatus(step, ctx()).status).toBe('blocked');
  });

  it('follows a chat that handed the work on, or posted its own plan', () => {
    const orch = session({ id: 'o', state: 'idle', stateSince: 200, handoffs: [{ id: 'w1', name: 'Build' }, { id: 'w2', name: 'Docs' }] });
    const step = { id: '1', title: 'Board plans', chat: 'o', linkedAt: 100 };
    const w1 = session({ id: 'w1', state: 'idle', stateSince: 300 });
    const w2 = session({ id: 'w2', state: 'working', stateSince: 300 });
    expect(stepStatus(step, ctx({ sessions: [orch, w1, w2] })).status).toBe('active');
    expect(stepStatus(step, ctx({ sessions: [orch, w1, { ...w2, state: 'idle' }] })).status).toBe('done');
    const own: BoardPlan = { owner: 'o', title: 'P', createdAt: 150, updatedAt: 150, steps: [{ id: '1', title: 'a', set: 'done' }, { id: '2', title: 'b' }] };
    expect(stepStatus(step, ctx({ sessions: [orch, w1, w2], plans: [own] }))).toMatchObject({ status: 'active', word: 'In progress · 1 of 2' });
  });

  it('keeps skipped whatever the chat does', () => {
    expect(stepStatus({ id: '1', title: 'x', chat: 'w1', set: 'skipped' }, ctx({ sessions: [session({ id: 'w1', state: 'working' })] })).status).toBe('skipped');
  });
});

describe('planView', () => {
  it('counts done and skipped, and rolls up what needs the owner first', () => {
    const plan: BoardPlan = { owner: 'o', title: 'P', createdAt: 0, updatedAt: 0, steps: [
      { id: '1', title: 'a', set: 'done' }, { id: '2', title: 'b', set: 'skipped' }, { id: '3', title: 'c', chat: 'w', linkedAt: 0 },
    ] };
    const v = planView(plan, ctx({ sessions: [session({ id: 'w', state: 'needs_you', need: 'question', stateSince: 5 })] }));
    expect(v).toMatchObject({ done: 2, total: 3, status: 'needs_you' });
    expect(planText(v, plan.steps)).toContain('! 3. c — Has a question [chat w]');
  });

  it('rolls up in order', () => {
    expect(rollup([])).toBe('pending');
    expect(rollup(['done', 'pending'])).toBe('active');
    expect(rollup(['done', 'skipped'])).toBe('done');
    expect(rollup(['blocked', 'failed'])).toBe('failed');
  });

  it('numbers new steps after the highest', () => {
    expect(nextStepId([{ id: '1', title: 'a' }, { id: '4', title: 'b' }])).toBe('5');
    expect(nextStepId([])).toBe('1');
  });
});

describe('a step is done only when its chat\'s outcome satisfies it', () => {
  const finished = (patch: Partial<Parameters<typeof session>[0]>) => ctx({ sessions: [session({ id: 'w', state: 'idle', stateSince: 500, lastPromptAt: 200, ...patch })] });
  const read = (title: string, patch: Partial<Parameters<typeof session>[0]>) => stepStatus({ id: '1', title, chat: 'w', linkedAt: 100 }, finished(patch));
  const released = { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.9' } } as const;

  it('reads what a title asks for', () => {
    expect(stepNeeds('Release and install')).toEqual({ stage: 'installed' });
    expect(stepNeeds('Release v0.2.0')).toEqual({ stage: 'released' });
    expect(stepNeeds('Write the release notes')).toEqual({});
    expect(stepNeeds('Owner reviews in the installed app instead of mockups')).toEqual({});
    expect(stepNeeds('Merge to main with tests green')).toEqual({ stage: 'main' });
    expect(stepNeeds('Verify the integrated build')).toEqual({ verified: true });
    expect(stepNeeds('Build set_plan and update_plan')).toEqual({ changed: true });
    expect(stepNeeds("Analyse Claude's planning")).toEqual({});
  });

  it('keeps an install step open while the chat only released', () => {
    expect(read('Release and install', { outcome: released })).toMatchObject({ status: 'pending', word: 'Released v0.1.9 · install pending', chat: 'w' });
    // The same for an infra chat whose own result is the release.
    expect(read('Release and install', { name: 'Release', chatKind: 'infra', outcome: released })).toMatchObject({ status: 'pending', word: 'Released v0.1.9 · install pending', chatKind: 'infra' });
    expect(read('Release and install', { outcome: { kind: 'verified', declared: true, where: { at: 'installed', version: 'v0.1.9' } } }))
      .toMatchObject({ status: 'done', word: 'Installed v0.1.9' });
    // Nothing said about where the work went: someone has to look.
    expect(read('Release and install', { outcome: { kind: 'unverified', declared: false } })).toMatchObject({ status: 'blocked', word: 'Activation unconfirmed' });
    expect(read('Merge to main', { outcome: { kind: 'verified', declared: true, where: { at: 'branch', branch: 'feat/x' } } })).toMatchObject({ status: 'pending', word: 'Branch feat/x · not merged · merge pending' });
  });

  it('asks for a check where the step verifies, and changes where it builds', () => {
    expect(read('Verify the build', { outcome: { kind: 'unverified', declared: true } })).toMatchObject({ status: 'needs_you', word: 'Needs check' });
    expect(read('Verify the build', { outcome: { kind: 'verified', declared: true } }).status).toBe('done');
    expect(read('Build the picker', { outcome: { kind: 'planned', declared: true } })).toMatchObject({ status: 'needs_you', detail: 'Finished turn · Planned only: nothing changed' });
    expect(read('Analyse the picker', { outcome: { kind: 'planned', declared: true } }).status).toBe('done');
  });

  it('holds a handed-on install step to the furthest its chats got', () => {
    const orch = session({ id: 'o', state: 'idle', stateSince: 300, lastPromptAt: 150, handoffs: [{ id: 'rel', name: 'Release' }] });
    const rel = session({ id: 'rel', state: 'idle', stateSince: 400, lastPromptAt: 200, outcome: released });
    expect(stepStatus({ id: '1', title: 'Release and install', chat: 'o', linkedAt: 100 }, ctx({ sessions: [orch, rel] }))).toMatchObject({ status: 'pending', word: 'Released v0.1.9 · install pending' });
  });

  // The owner's plan: "Release new version and install" showed ✓ on "Released v0.1.10" while the
  // Mac ran v0.1.9 with v0.1.10 staged.
  const released10 = { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.10' } } as const;
  const installed10 = { kind: 'verified', declared: true, where: { at: 'installed', version: 'v0.1.10' } } as const;
  const onMac = (title: string, outcome: object, appVersion?: string, patch: Partial<Parameters<typeof session>[0]> = {}) => {
    const plan: BoardPlan = { owner: 'o', title: 'Ship', createdAt: 0, updatedAt: 0, steps: [{ id: '1', title: 'Fix it', set: 'done' }, { id: '2', title, chat: 'w', linkedAt: 100 }] };
    const c = { ...finished({ outcome: outcome as never, ...patch }), ...(appVersion ? { appVersion } : {}) };
    return planView(plan, c);
  };

  it('keeps "Release new version and install" open on Released v0.1.10, and out of the count', () => {
    const v = onMac('Release new version and install', released10);
    expect(v.steps[1]).toMatchObject({ status: 'pending', word: 'Released v0.1.10 · install pending' });
    expect(v).toMatchObject({ done: 1, total: 2, status: 'active' });
    expect(v.settledAt).toBeUndefined();
    // So does an infra chat, and an install chat carried by a step whose title does not say install.
    expect(onMac('Release new version and install', released10, undefined, { name: 'Release', chatKind: 'infra' }).steps[1]).toMatchObject({ status: 'pending', chatKind: 'infra' });
    expect(onMac('Ship v0.1.10', released10, undefined, { name: 'Install v0.1.10', chatKind: 'infra' }).steps[1]).toMatchObject({ status: 'pending', word: 'Released v0.1.10 · install pending' });
  });

  it('reads an install step against the version this Mac runs, where it is known', () => {
    // Released, and the Mac still runs the old version: install pending, with why.
    expect(onMac('Release new version and install', released10, '0.1.9').steps[1]).toMatchObject({ status: 'pending', word: 'Released v0.1.10 · install pending', detail: 'This Mac still runs v0.1.9' });
    // The chat said Installed, but the update is only staged: the app still runs v0.1.9.
    expect(onMac('Release new version and install', installed10, '0.1.9').steps[1]).toMatchObject({ status: 'pending', word: 'Staged v0.1.10 · install pending' });
    // Matching versions alone do not prove the release was installed.
    expect(onMac('Release new version and install', released10, '0.1.10').steps[1]).toMatchObject({ status: 'blocked', word: 'Activation unconfirmed' });
    expect(onMac('Release new version and install', installed10, '0.1.11').steps[1]).toMatchObject({ status: 'done', word: 'Installed v0.1.10' });
    expect(onMac('Release new version and install', released10, '0.1.10')).toMatchObject({ done: 1, status: 'blocked' });
    // Not known (a development build): the chat's word, Installed vX.
    expect(onMac('Release new version and install', installed10).steps[1]).toMatchObject({ status: 'done', word: 'Installed v0.1.10' });
    // A release-only step does not wait for the install.
    expect(onMac('Release v0.1.10', released10, '0.1.9').steps[1]?.status).toBe('done');
  });
});

describe('a queued chat that started', () => {
  const step = { id: '5', title: 'Performance pass', chat: 'plan:run-0f6edefc', linkedAt: 100 };
  const chat = session({ id: 'codex:01a23680', state: 'idle', stateSince: 500, lastPromptAt: 110, outcome: { kind: 'verified', declared: true, where: { at: 'main' } } });

  it('reads as the chat it became after its run leaves the queue', () => {
    // The run finished and was retired from the queue: without the receipt the step was Blocked.
    expect(stepStatus(step, ctx({ sessions: [chat] }))).toMatchObject({ status: 'blocked', detail: 'Its queued chat is no longer in the queue' });
    const resolve = (id: string) => (id === 'plan:run-0f6edefc' ? 'codex:01a23680' : id);
    expect(stepStatus(step, ctx({ sessions: [chat], resolve }))).toMatchObject({ status: 'done', chat: 'codex:01a23680' });
    // One that has not started stays read from its run.
    expect(stepStatus(step, ctx({ runs: [run({ id: 'run-0f6edefc' })], resolve: (id) => id })).status).toBe('pending');
  });
});

describe('a finished plan quiets down', () => {
  const plan: BoardPlan = { owner: 'o', title: 'P', createdAt: 0, updatedAt: 100, steps: [{ id: '1', title: 'a', chat: 'w', linkedAt: 0 }, { id: '2', title: 'b', set: 'skipped' }] };
  const view = planView(plan, ctx({ sessions: [session({ id: 'w', state: 'idle', stateSince: 5_000, lastPromptAt: 10 })] }));

  it('settles when its last step does', () => {
    expect(view).toMatchObject({ status: 'done', settledAt: 5_000 });
    expect(planView({ ...plan, steps: [{ id: '1', title: 'a' }] }, ctx()).settledAt).toBeUndefined();
  });

  it('shows Done, folds, and leaves the card once seen or after an hour', () => {
    expect(planPhase(view, 5_000 + 10)).toEqual({ phase: 'open', next: 5_000 + PLAN_FOLD_MS });
    expect(planPhase(view, 5_000 + PLAN_FOLD_MS)).toEqual({ phase: 'folded', next: 5_000 + PLAN_HIDE_MS });
    expect(planPhase(view, 5_000 + PLAN_FOLD_MS, 6_000).phase).toBe('gone');
    // Seen before it settled does not count.
    expect(planPhase(view, 5_000 + PLAN_FOLD_MS, 4_000).phase).toBe('folded');
    expect(planPhase(view, 5_000 + PLAN_HIDE_MS)).toEqual({ phase: 'gone', next: null });
  });

  it('never folds a failed or blocked plan', () => {
    const blocked = planView({ ...plan, steps: [{ id: '1', title: 'a', chat: 'plan:run-x' }] }, ctx());
    expect(blocked.status).toBe('blocked');
    expect(planPhase(blocked, 1e12)).toEqual({ phase: 'open', next: null });
  });
});

describe('compareVersions', () => {
  it('compares release numbers, not strings', () => {
    expect(compareVersions('0.1.9', 'v0.1.10')).toBeLessThan(0);
    expect(compareVersions('v0.1.10', '0.1.10')).toBe(0);
    expect(compareVersions('0.2.0', 'v0.1.31')).toBeGreaterThan(0);
    expect(compareVersions('dev', 'v0.1.10')).toBeNull();
  });
});

it('keeps two assignments on one worker independent across cancellation, follow-up and relaunch', () => {
  const plan: BoardPlan = { owner: 'o', title: 'Ship', createdAt: 1, updatedAt: 2, steps: [
    { id: '1', title: 'Install the app', chat: 'w', queue: { id: 'run-a', after: [], mode: 'all' } },
    { id: '2', title: 'Verify recovery', chat: 'w', assignmentId: 'b' },
    { id: '3', title: 'Prepare another release', chat: 'w', assignmentId: 'c' },
  ] };
  const base = { origin: 'o', worker: 'w', at: 1, superseded: true as const };
  const evidence = { completedAt: 9, outcome: { kind: 'unverified' as const, declared: true, where: { at: 'released' as const, version: 'v1.2.1' } } };
  const c: PlanContext = { sessions: [session({ id: 'w', stopped: true })], appVersion: '1.3.0', workerAssignments: [
    { ...base, id: 'run-a', outcome: 'finished', evidence },
    { ...base, id: 'b', outcome: 'finished', evidence },
    { ...base, id: 'c', outcome: 'stopped' },
  ] };
  expect(planView(plan, c).steps.map(s => s.word)).toEqual(['Activation unconfirmed', 'Needs check', 'Stopped']);
  const next = structuredClone(c);
  next.workerAssignments![1]!.evidence!.walkthroughPassed = true;
  next.sessions = [session({ id: 'w', lastAnswer: 'Tests passed.', stateSince: 100 })];
  expect(planView(plan, next)).toMatchObject({ done: 1, total: 3 });
  expect(planView(plan, { ...next, appVersion: '1.1.0' }).done).toBe(1);
});

it('uses the continuation queue and its marked result even when the destination already shows a fresh merge', () => {
  const step = { id: '2', title: 'Merge to main', chat: 'worker', linkedAt: 10, queue: { id: 'run-next', after: ['release'], mode: 'all' as const } };
  const sessions = [session({ id: 'worker', state: 'idle', stateSince: 200, lastPromptAt: 100,
    outcome: { kind: 'verified', declared: true, where: { at: 'main' } } })];
  const queued = run({ id: step.queue.id, target: { kind: 'session', id: 'worker' }, node: 'worker' });
  const receipt = { id: step.queue.id, origin: 'owner', worker: 'worker', at: 300, outcome: 'pending' as const };
  const read = (extra: Partial<PlanContext>) => stepStatus(step, { sessions, ...extra }, 0, 'owner');
  expect(read({ runs: [queued] })).toMatchObject({ status: 'pending', word: 'Waiting', chat: 'worker' });
  expect(read({ runs: [{ ...queued, status: 'blocked' }] }).status).toBe('blocked');
  expect(read({ workerAssignments: [receipt] }).status).toBe('pending');
  expect(read({ workerAssignments: [{ ...receipt, working: true }] }).status).toBe('active');
  expect(read({ workerAssignments: [{ ...receipt, outcome: 'permission' }] }).status).toBe('needs_you');
  expect(read({ workerAssignments: [{ ...receipt, outcome: 'unknown' }] }).word).toBe('Unconfirmed');
  expect(read({ workerAssignments: [{ ...receipt, outcome: 'finished', evidence: {
    completedAt: 400, outcome: { kind: 'verified', declared: true, where: { at: 'main' } },
  } }] })).toMatchObject({ status: 'done', settledAt: 400 });
});

it('distinguishes verification for a later stage from an instruction to perform it', () => {
  for (const title of [
    'Recheck the combined local dev revision for release.',
    'Verify the build ahead of the release',
    'Run the tests before merge to main',
    'Check the release candidate for install',
    'Validate release readiness. Do not publish or install.',
    'Verify the release notes',
    'Run the release tests',
    'Verify for release. Do not push, tag, publish, or install.',
  ]) expect(stepNeeds(title), title).toEqual({ verified: true });
  expect(stepNeeds('Wait for release and verify it')).toEqual({ stage: 'released' });
  expect(stepNeeds('Verify for release and publish the DMG')).toEqual({ verified: true, stage: 'released' });
  expect(stepNeeds('Verify and release the candidate')).toEqual({ verified: true, stage: 'released' });
  expect(stepNeeds('Recheck the build for release. Then merge to main.')).toEqual({ verified: true, stage: 'main' });
  expect(stepNeeds('Check the release candidate and install it')).toEqual({ verified: true, stage: 'installed' });
  expect(stepNeeds('Release the app. Do not install it.')).toEqual({ stage: 'released' });
});

describe('operation-scoped handoffs', () => {
  const source = { origin: 'coordinator', operation: 'first', worker: 'w', turn: 'original' };
  const step = { id: '1', title: 'Fix plugin discovery', chat: 'w', linkedAt: 100, assignmentId: 'work', source };
  const receipt = { id: 'work', worker: 'w', origin: 'coordinator', at: 100, operation: { chat: 'coordinator', id: 'first', title: 'Install plugin' },
    title: 'Install plugin', outcome: 'finished' as const, evidence: { completedAt: 200, outcome: { kind: 'verified' as const, declared: true,
      where: { at: 'installed' as const, version: 'v1.0.0' } } } };
  const card = session({ id: 'w', chatKind: 'infra', state: 'working', stateSince: 500, lastPromptAt: 500 });
  it('separates plugin and Canvas versions without accepting a release in place of installation', () => {
    const c = ctx({ sessions: [card], workerAssignments: [receipt], appVersion: '0.4.0' });
    expect(stepStatus(step, c).word).toBe('Installed v1.0.0');
    expect(stepStatus({ ...step, title: 'Install the app and plugin' }, c).word).toContain('install pending');
    const earlier = { ...receipt, evidence: { completedAt: 200, outcome: { ...receipt.evidence.outcome, where: { at: 'released' as const, version: 'v1.0.0' } } } };
    expect(stepStatus(step, { ...c, appVersion: '3.0.0', workerAssignments: [earlier] }).word).toContain('install pending');
  });

  it('keeps the matching completed attempt while a second task runs, and never borrows an idle answer on a retry', () => {
    const pending = { ...receipt, outcome: 'pending' as const, evidence: undefined, working: true as const };
    const stale = { ...card, state: 'idle' as const, outcome: { kind: 'planned' as const, declared: true } };
    expect(stepStatus(step, ctx({ sessions: [card], workerAssignments: [receipt] })).status).toBe('done');
    expect(stepStatus(step, ctx({ sessions: [stale], workerAssignments: [pending] })).status).toBe('active');
    expect(stepStatus(step, ctx({ sessions: [stale], workerAssignments: [{ ...pending, working: undefined }] })).word).toBe('Unconfirmed');
    expect(stepStatus(step, ctx({ sessions: [{ ...stale, state: 'needs_you', need: 'permission' }], workerAssignments: [pending] })).word).toBe('Needs approval');
    const wait = run({ id: 'run-next', target: { kind: 'session', id: 'w' }, reason: 'Two prerequisites' });
    const retry = { ...step, source: undefined, assignmentId: undefined, queue: { id: wait.id, after: ['a','b'], mode: 'all' as const } };
    expect(stepStatus(retry, ctx({ sessions: [stale], workerAssignments: [receipt], runs: [wait] }))).toMatchObject({ word: 'Waiting', detail: 'Two prerequisites' });
  });
});

it('keeps a planning acknowledgement in progress while its worker is confirmed running', () => {
  const step = { id: '3', title: 'Fix discovery', chat: 'c', linkedAt: 200 };
  const sessions = [session({ id: 'c', state: 'idle', outcome: { kind: 'planned', declared: true }, stateSince: 250 })];
  const a = { id: 'new', origin: 'c', worker: 'w', at: 220, working: true as const, outcome: 'pending' as const };
  expect(stepStatus(step, { sessions, workerAssignments: [a] }).word).toBe('In progress');
  for (const other of [{ ...a, at: 100 }, { ...a, superseded: true as const }, { ...a, origin: 'elsewhere' }]) {
    expect(stepStatus(step, { sessions, workerAssignments: [other] }).word).toBe('Needs check');
  }
});
