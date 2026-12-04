import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handoffOf } from '../../shared/delegation.ts';
import type { SessionView } from '../../shared/types.ts';
import { session } from '../../web/src/testSession.ts';
import { projectProfile } from '../agent/project.ts';
import { define, type CanvasApi } from '../agent/tools.ts';
import { RunStore } from '../runs/store.ts';
import { planId } from '../../shared/runs.ts';
import { followStartedRuns, PlanStore } from './store.ts';
import { chatInAnswer, linkTime, planTools, type PlansApi } from './tools.ts';

async function harness(sessions: SessionView[] = [], now = 1_000_000) {
  const store = await PlanStore.load(null);
  let clock = now;
  const plans: PlansApi = {
    get: (o) => store.get(o), put: (p) => store.put(p), remove: (o) => store.remove(o), now: () => clock,
    context: () => ({ sessions, runs: [], plans: store.all() }),
  };
  const tools = planTools(define, { plans: () => plans, owner: () => 'orch', dispatch: 'create_chat' });
  const call = (name: string, args: Record<string, unknown> = {}) => tools.find((t) => t.name === name)!.handler({} as CanvasApi, args);
  return { store, plans, call, tick: (ms: number) => { clock += ms; } };
}

describe('set_plan and update_plan', () => {
  it('posts a plan with numbered steps and reads it back with live statuses', async () => {
    const { store, call } = await harness();
    const r = await call('set_plan', { title: 'Board plans', steps: [{ title: 'Analyse' }, { title: 'Build' }, { title: 'Merge' }] });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('0 of 3 done');
    expect(r.text).toContain('○ 2. Build — To do');
    expect(store.get('orch')!.steps.map((s) => s.id)).toEqual(['1', '2', '3']);
  });

  it('lets the agent set only steps no chat carries; a linked step follows its chat', async () => {
    const worker = session({ id: 'w1', state: 'working', stateSince: 1_000_100, lastPromptAt: 1_000_100 });
    const { call } = await harness([worker], 1_000_200);
    await call('set_plan', { title: 'P', steps: [{ title: 'Analyse' }, { title: 'Build', chat: 'w1' }] });
    const done = await call('update_plan', { steps: [{ id: '1', status: 'done' }] });
    expect(done.text).toContain('✓ 1. Analyse — Done');
    expect(done.text).toContain('▸ 2. Build — In progress');
    const refused = await call('update_plan', { steps: [{ id: '2', status: 'done' }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('status comes from the chat');
    expect((await call('update_plan', { steps: [{ id: '2', status: 'skipped' }] })).text).toContain('– 2. Build — Skipped');
  });

  it('adds, renames, unlinks and clears', async () => {
    const { store, call } = await harness();
    await call('set_plan', { title: 'P', steps: [{ title: 'a', chat: 'w9' }] });
    await call('update_plan', { title: 'Q', steps: [{ title: 'b' }, { id: '1', title: 'A', chat: null }] });
    expect(store.get('orch')).toMatchObject({ title: 'Q', steps: [{ id: '1', title: 'A' }, { id: '2', title: 'b' }] });
    expect(store.get('orch')!.steps[0]!.chat).toBeUndefined();
    expect((await call('update_plan', { steps: [{ id: '7', title: 'x' }] })).isError).toBe(true);
    expect((await call('update_plan', { clear: true })).text).toBe('Took your plan off the board.');
    expect(store.get('orch')).toBeUndefined();
    expect((await call('update_plan', {})).isError).toBe(true);
  });
});

describe('linking', () => {
  it('counts a chat\'s work from the turn it is in, or a prompt after the plan, else from now', () => {
    const ctx = { sessions: [session({ id: 'busy', state: 'working', stateSince: 50, lastPromptAt: 40 }), session({ id: 'after', lastPromptAt: 300 }), session({ id: 'old', lastPromptAt: 100 })] };
    expect(linkTime(ctx, 'busy', 200, 500)).toBe(40);
    expect(linkTime(ctx, 'after', 200, 500)).toBe(300);
    expect(linkTime(ctx, 'old', 200, 500)).toBe(500);
    expect(linkTime(ctx, 'missing', 200, 500)).toBe(500);
  });

  it('reads the chat a dispatch answer names', () => {
    expect(chatInAnswer('3f1c-uuid-like-id')).toBe('3f1c-uuid-like-id');
    expect(chatInAnswer('codex:019a2b It starts in Auto, not Turbo: …')).toBe('codex:019a2b');
    expect(chatInAnswer('Planned "Install" as plan:run-ab12cd34: it starts by itself once w1 has finished.')).toBe('plan:run-ab12cd34');
    expect(chatInAnswer('Handed the task to the project orchestrator for /w. Its chat id is orch-1.')).toBe('orch-1');
    expect(chatInAnswer('This worker is busy.')).toBeNull();
  });

  it('links a step when create_chat and continue_chat carry `step`, keeping the handoff readable', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-plans-'));
    const store = await PlanStore.load(path.join(tmp, 'plans.json'));
    const sessions = [session({ id: 'orch', cwd: '/work/a' }), session({ id: 'manual', cwd: '/work/a' })];
    const plans: PlansApi = { get: (o) => store.get(o), put: (p) => store.put(p), remove: (o) => store.remove(o), now: () => 5_000, context: () => ({ sessions, plans: store.all() }) };
    const queue = await RunStore.load(null);
    const actions = {
      runs: { views: () => [], maxRunning: () => ({}), apply: queue.apply.bind(queue), queue: queue.queue.bind(queue), messages: () => [] },
      folders: async () => ['/work/a'], sessions: () => sessions, isOrchestrator: (id: string) => id === 'orch',
      options: vi.fn(), create: vi.fn().mockResolvedValue('new-chat'), send: vi.fn(), rename: vi.fn(), attachments: async () => [],
      orchestratorId: () => 'orch', plans,
    };
    const profile = projectProfile({ connection: 'claude-api', folder: '/work/a' }, actions);
    const call = (name: string, args: Record<string, unknown>) => profile.tools.find((t) => t.name === name)!.handler({} as CanvasApi, args);
    await call('set_plan', { title: 'P', steps: [{ title: 'Build' }, { title: 'Docs' }] });
    const created = await call('create_chat', { provider: 'claude', title: 'Build', prompt: 'Build it', step: '1' });
    expect(created.text).toBe('new-chat\nStep 1 of your plan now follows this chat.');
    expect(handoffOf({ name: 'create_chat', target: 'Build', output: created.text, failed: false })).toEqual({ id: 'new-chat', name: 'Build' });
    const sent = await call('continue_chat', { id: 'manual', prompt: 'Write docs', step: '2' });
    expect(sent.text).toContain('Step 2 of your plan now follows this chat.');
    expect(store.get('orch')!.steps.map((s) => s.chat)).toEqual(['new-chat', 'manual']);
    expect((await call('continue_chat', { id: 'manual', prompt: 'More', step: '9' })).text).toContain('Your plan has no step 9');
    const queued = await call('continue_chat', { id: 'manual', prompt: 'Ship', step: '2', after: ['orch'] });
    expect(queued.isError).toBe(false);
    await store.flush();
    const again = await PlanStore.load(path.join(tmp, 'plans.json'), 6_000);
    expect(again.get('orch')!.steps[1]).toMatchObject({ chat: 'manual', queue: { id: queue.runs()[0]!.id, after: ['orch'], mode: 'all' } });
    expect(again.get('orch')!.steps[0]).toMatchObject({ chat: 'new-chat', linkedAt: expect.any(Number) });
  });
});

describe('PlanStore', () => {
  it('drops damaged and old plans when it reads the file, and keeps one plan per owner', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-plans-'));
    const file = path.join(tmp, 'plans.json');
    const good = { owner: 'a', title: 'A', steps: [{ id: '1', title: 's' }], createdAt: 100, updatedAt: 100 };
    fs.writeFileSync(file, JSON.stringify({ version: 1, plans: [good, { owner: 'b', title: 'B', steps: 'x' }, { ...good, owner: 'old', updatedAt: -1e12 }] }));
    const store = await PlanStore.load(file, 1000);
    expect(store.all().map((p) => p.owner)).toEqual(['a']);
    store.put({ ...good, title: 'A2' });
    expect(store.all()).toHaveLength(1);
    expect(() => store.put({ ...good, steps: Array.from({ length: 13 }, (_, i) => ({ id: String(i), title: 't' })) })).toThrow();
  });
});

// The owner's "Performance pass": linked to plan:run-0f6edefc, which started as a Codex chat and
// finished; the step then read "Blocked: its queued chat is no longer in the queue".
describe('a step linked to a queued chat follows the chat it started as', () => {
  const draft = { target: { kind: 'new', cwd: '/work/a', provider: 'codex', model: null, effort: null, mode: null, title: 'Performance pass' }, prompt: 'Profile it', by: 'orchestrator' } as const;
  const day = 24 * 60 * 60 * 1000;

  it('for good: written into the plan when it starts, and still there after a restart and the receipt expiring', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-plans-'));
    let now = 1_000_000;
    const runs = await RunStore.load(path.join(tmp, 'runs.json'), () => now);
    const plans = await PlanStore.load(path.join(tmp, 'plans.json'), now);
    followStartedRuns(plans, runs);
    const planned = runs.queue({ ...draft, after: ['build'] });
    plans.put({ owner: 'orch', title: 'P', createdAt: now, updatedAt: now, steps: [{ id: '5', title: 'Performance pass', chat: planId(planned.id), linkedAt: now }] });
    await runs.markStarted(planned.id, 'codex:01a23680');
    expect(plans.get('orch')!.steps[0]!.chat).toBe('codex:01a23680');
    runs.retire([planned.id]);
    await runs.flush();
    await plans.flush();
    // Three days on: the queue no longer knows the run, and its receipt has expired.
    now += 3 * day;
    const runsAgain = await RunStore.load(path.join(tmp, 'runs.json'), () => now);
    expect(runsAgain.resolvePlan(planId(planned.id))).toBe(planId(planned.id));
    const again = await PlanStore.load(path.join(tmp, 'plans.json'), now);
    followStartedRuns(again, runsAgain);
    expect(again.get('orch')!.steps[0]).toMatchObject({ chat: 'codex:01a23680', linkedAt: 1_000_000 });
  });

  it('on startup, for one that started while the plan still named the queued chat', async () => {
    const runs = await RunStore.load(null);
    const planned = runs.queue({ ...draft, after: ['build'] });
    await runs.markStarted(planned.id, 'codex:01a23680');
    const plans = await PlanStore.load(null);
    plans.put({ owner: 'orch', title: 'P', createdAt: 0, updatedAt: 0, steps: [{ id: '5', title: 'Performance pass', chat: planId(planned.id), linkedAt: 0 }] });
    followStartedRuns(plans, runs);
    expect(plans.get('orch')!.steps[0]!.chat).toBe('codex:01a23680');
  });

  it('in the tools: linking one that started links the chat, and the readback follows it', async () => {
    const chat = session({ id: 'codex:01a23680', state: 'working', stateSince: 1_000_100, lastPromptAt: 1_000_100 });
    const { store, plans, call } = await harness([chat]);
    const ctx = plans.context;
    plans.context = () => ({ ...ctx(), resolve: (id: string) => (id === 'plan:run-0f6edefc' ? 'codex:01a23680' : id) });
    await call('set_plan', { title: 'P', steps: [{ title: 'Performance pass' }] });
    await call('update_plan', { steps: [{ id: '1', chat: 'plan:run-0f6edefc' }] });
    expect(store.get('orch')!.steps[0]!.chat).toBe('codex:01a23680');
    // A plan stored before the fix, still naming the queued chat, whose run has left the queue.
    store.put({ ...store.get('orch')!, steps: [{ id: '1', title: 'Performance pass', chat: 'plan:run-0f6edefc', linkedAt: 1_000_000 }] });
    const text = (await call('update_plan')).text;
    expect(text).toContain('1. Performance pass — In progress');
    expect(text).not.toContain('no longer in the queue');
  });
});
