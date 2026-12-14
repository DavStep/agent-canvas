// The queue's additions for workflows (server/workflows/runner.ts): a run's hold, `setAfter`, the
// workflow tag kept on disk, and the scheduler's compose hook.
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../shared/types.ts';
import { evaluate, finished } from './evaluate.ts';
import { RunScheduler } from './scheduler.ts';
import { afterRelaunch, isRun, RunStore } from './store.ts';

const card = (patch: Partial<SessionView> & { id: string }): SessionView => ({
  provider: 'claude', hostId: null, name: patch.id, cwd: '/work/app', folder: 'app', state: 'idle', need: null,
  activity: null, rawStatus: 'idle', stateSince: 0, startedAt: 0, branch: 'main', model: null,
  lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...patch,
});
const NEW = { kind: 'new' as const, cwd: '/work/app', provider: 'claude' as const, model: null, effort: null, mode: null, title: 'Step' };

describe('a held run', () => {
  it('compares long workflow reasons exactly as they are stored', async () => {
    const store = await RunStore.load(null);
    const hold = { status: 'waiting' as const, reason: 'x'.repeat(320) };
    const run = store.queue({ target: NEW, after: [], prompt: 'go', by: 'owner', hold });
    let changes = 0;
    store.onChange(() => { changes++; });
    store.setHold(run.id, hold);
    store.setHold(run.id, { ...hold, reason: hold.reason + '!' });
    expect(changes).toBe(0);
    store.setHold(run.id, { ...hold, status: 'blocked' });
    expect(changes).toBe(1);
    expect(store.run(run.id)?.hold?.reason).toHaveLength(300);
  });

  it('shows its hold instead of starting, even when what it waits for is done', async () => {
    const store = await RunStore.load(null, () => 100_000);
    const run = store.queue({ target: NEW, after: ['a'], prompt: 'go', by: 'owner', hold: { status: 'waiting', reason: 'Waiting for your look at “A”' } });
    const sessions = [card({ id: 'a', state: 'idle', stateSince: 1 })];
    const held = evaluate({ runs: store.runs(), sessions, maxRunning: {}, now: 100_000 });
    expect(held.ready).toEqual([]);
    expect(held.views[0]).toMatchObject({ status: 'waiting', reason: 'Waiting for your look at “A”' });
    store.setHold(run.id, { status: 'blocked', reason: 'Blocked: “A” failed' });
    expect(evaluate({ runs: store.runs(), sessions, maxRunning: {}, now: 100_000 }).views[0]).toMatchObject({ status: 'blocked', reason: 'Blocked: “A” failed' });
    store.setHold(run.id, null);
    expect(evaluate({ runs: store.runs(), sessions, maxRunning: {}, now: 105_000 }).ready).toEqual([run.id]);
  });

  it('keeps its hold and workflow tag on disk, and drops a damaged one', () => {
    const base = { id: 'r', target: NEW, after: [], mode: 'all', prompt: 'p', handOff: false, by: 'agent', createdAt: 1, state: 'waiting' };
    expect(isRun({ ...base, workflow: { run: 'wf-1', step: 'fix' }, hold: { status: 'waiting', reason: 'x' } })).toBe(true);
    expect(isRun({ ...base, hold: { status: 'started', reason: 'x' } })).toBe(false);
    expect(isRun({ ...base, workflow: { run: 1 } })).toBe(false);
    expect(afterRelaunch([{ ...base, workflow: { run: 'wf-1', step: 'fix' } }], {}, 2).runs[0]!.workflow).toEqual({ run: 'wf-1', step: 'fix' });
  });

  it('setHold leaves a run on its way alone and writes nothing when nothing changes', async () => {
    const store = await RunStore.load(null);
    const run = store.queue({ target: NEW, after: [], prompt: 'go', by: 'owner' });
    let changes = 0;
    store.onChange(() => { changes++; });
    store.setHold(run.id, null);
    expect(changes).toBe(0);
    store.setHold(run.id, { status: 'waiting', reason: 'x' });
    store.setHold(run.id, { status: 'waiting', reason: 'x' });
    expect(changes).toBe(1);
    await store.markStarting(run.id);
    store.setHold(run.id, null);
    expect(store.run(run.id)!.hold).toEqual({ status: 'waiting', reason: 'x' });
  });

  it('setAfter can leave a run waiting for nothing (unlike unlink, which removes it), and refuses a loop', async () => {
    const store = await RunStore.load(null);
    const a = store.queue({ target: NEW, after: [], prompt: 'a', by: 'owner' });
    const b = store.queue({ target: NEW, after: [`plan:${a.id}`], prompt: 'b', by: 'owner' });
    store.setAfter(b.id, []);
    expect(store.run(b.id)!.after).toEqual([]);
    store.setAfter(a.id, [`plan:${b.id}`]);
    expect(() => store.setAfter(b.id, [`plan:${a.id}`])).toThrow(/loop/);
  });
});

describe('the compose hook', () => {
  it('lets a run’s text be decided when it is sent', async () => {
    const store = await RunStore.load(null);
    store.queue({ target: NEW, after: [], prompt: 'stored', by: 'owner', workflow: { run: 'wf', step: 's' } });
    const texts: string[] = [];
    const scheduler = new RunScheduler({
      store, sessions: () => [], tickMs: 60_000,
      compose: (run) => (run.workflow ? `filled for ${run.workflow.step}` : null),
      launch: async (_run, text) => { texts.push(text); return 'x'; },
    });
    scheduler.tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(texts).toEqual(['filled for s']);
  });
});

describe('a session whose finished answer asks the owner', () => {
  it('has finished its turn: a run after it may go', () => {
    const base = { state: 'needs_you', need: 'question' } as SessionView;
    expect(finished({ ...base, askedInAnswer: true })).toBe(true);
    expect(finished(base)).toBe(false);
  });
});
