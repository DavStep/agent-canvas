import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { RunStore } from '../server/runs/store.ts';
import { RunScheduler } from '../server/runs/scheduler.ts';
import { reviewKey } from '../shared/updateReview.ts';
import type { SessionView } from '../shared/types.ts';
import { session } from '../web/src/testSession.ts';
import { assignUpdateReview } from './updateReview.ts';

const root = '/fixture/app';
const owned = 'web/src/Owned.tsx';
const orphan = 'web/src/Orphan.tsx';
const editor = session({ id: 'owner', cwd: root, state: 'working', recentSteps: [{ kind: 'edit', path: owned, label: 'Edit Owned.tsx', status: 'done' }] });
const hold = { status: 'available' as const, failed: false, queued: true, held: [owned, orphan], roots: [root], notes: { installed: '1.0.0', next: '1.0.1', releases: [] } };
const target = async (cwd: string) => ({ kind: 'new' as const, cwd, provider: 'codex' as const, title: 'Review app update files', model: null, mode: null, effort: null });

it('assigns only unmatched files, dispatches once and finds the same review after reopening', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'update-review-'));
  try {
    const file = path.join(dir, 'runs.json');
    let store = await RunStore.load(file);
    const assign = () => assignUpdateReview(store, async () => {}, () => hold, () => [editor], target);
    await Promise.all([assign(), assign()]);
    const [run] = store.runs();
    expect(store.runs()).toHaveLength(1);
    expect(run?.prompt).toContain(orphan);
    expect(run?.prompt).not.toContain(owned);
    const launch = vi.fn(async () => 'worker');
    const sessions: SessionView[] = [editor];
    const scheduler = new RunScheduler({ store, launch, sessions: () => sessions, retain: r => r.requestKey === reviewKey('1.0.0') });
    scheduler.tick();
    await vi.waitFor(() => expect(store.run(run!.id)?.state).toBe('started'));
    sessions.push(session({ id: 'worker', cwd: root, stateSince: Date.now() + 1000 }));
    scheduler.tick();
    await scheduler.stop();
    store = await RunStore.load(file);
    await assign();
    expect(store.runs()).toHaveLength(1);
    expect(store.runs()[0]?.startedId).toBe('worker');
    expect(launch).toHaveBeenCalledTimes(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('reports login failures and rechecks ownership before dispatch', async () => {
  const store = await RunStore.load(null);
  const sessions = [editor];
  const assign = (prepare: typeof target) => assignUpdateReview(store, async () => {}, () => hold, () => sessions, prepare);
  await expect(assign(async () => { throw new Error('Sign in first'); })).rejects.toThrow('Sign in first');
  await expect(assign(async cwd => {
    sessions.push({ ...editor, recentSteps: [{ kind: 'edit', path: orphan, label: 'Edit', status: 'running' }] });
    return target(cwd);
  })).rejects.toThrow('hold changed');
  expect(store.runs()).toHaveLength(0);
});
