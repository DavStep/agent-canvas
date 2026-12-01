import { describe, expect, it } from 'vitest';
import { session } from '../web/src/testSession.ts';
import type { RunView } from './runs.ts';
import { nextStepId, planText, planView, rollup, stepStatus, type BoardPlan, type PlanContext } from './plans.ts';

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
