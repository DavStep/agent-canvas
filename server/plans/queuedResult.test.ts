import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { markSubmission } from '../../shared/operations.ts';
import { planText, planView, type BoardPlan } from '../../shared/plans.ts';
import { boardPlanViews, chatPlan } from '../../web/src/plans/boardPlans.ts';
import { session } from '../../web/src/testSession.ts';
import { WorkerResults } from '../agent/workerResults.ts';
import { ChatNotes } from '../chatNotes.ts';
import { restorePlanResults } from './legacyQueue.ts';
import { PlanStore } from './store.ts';

it('repairs a retired continuation from its own completed turn, once, without replaying a send or changing the plan', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'queued-result-'));
  try {
    const now = Date.now(), seconds = Math.floor(now / 1000);
    const worker = 'codex:w', origin = 'owner';
    const keys = ['run-next', 'run-stale', 'run-missing', 'run-stopped', 'run-blocked'];
    const plan: BoardPlan = { owner: origin, title: 'Update', createdAt: now, updatedAt: now,
      steps: keys.map(id => ({ id, title: 'Merge to main', chat: worker, linkedAt: now - 20000, queue: { id, mode: 'all', after: ['release'] } })) };
    const plans = await PlanStore.load(null, now, [plan]);
    const file = path.join(dir, 'results.json'), notesFile = path.join(dir, 'notes.json');
    await writeFile(file, JSON.stringify({ deliveries: keys.map(key => ({
      key, worker, origin, at: now - 10000, delivered: true, sent: true, outcome: key === 'run-stopped' ? 'stopped' : 'unknown',
    })) }));
    const notes = await ChatNotes.load(notesFile);
    await notes.add(origin, 'Worker result · unknown', 'warn', { key: 'run-next', worker }).saved;
    const db = new DatabaseSync(path.join(dir, 'thread_history_1.sqlite'));
    db.exec('CREATE TABLE thread_items(thread_id, turn_id, rollout_ordinal INTEGER, item_type, item_json, item_id); CREATE TABLE thread_turns(thread_id,turn_id,started_at,completed_at,status,final_agent_item_id)');
    const put = db.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?)');
    const finish = db.prepare('INSERT INTO thread_turns VALUES (?, ?, ?, ?, ?, ?)');
    for (const [i, key] of ['run-stale', 'run-next', 'other', 'run-stopped', 'run-blocked'].entries()) {
      const end = key === 'run-stale' ? seconds - 12 : seconds - 5 + i;
      put.run('w', key, i * 4, 'userMessage', JSON.stringify({ content: [{ text: markSubmission('Review', key) }] }), 'u' + i);
      put.run('w', key, i * 4 + 1, 'fileChange', JSON.stringify({ status: 'completed', changes: [{ path: 'app.ts' }] }), 'f' + i);
      put.run('w', key, i * 4 + 2, 'commandExecution', JSON.stringify({ command: 'npm test', exitCode: 0 }), 't' + i);
      const text = key === 'run-blocked' ? 'Outcome: Blocked' : 'Outcome: Changed · verified · merged to main';
      put.run('w', key, i * 4 + 3, 'agentMessage', JSON.stringify({ phase: 'final_answer', text }), 'a' + i);
      finish.run('w', key, end - 1, end, 'completed', 'a' + i);
    }
    db.close();
    const deps = { changed: vi.fn(), read: vi.fn(), post: vi.fn() };
    const results = await WorkerResults.open(file, deps);
    const snapshot = (r: WorkerResults) => structuredClone({ plans: plans.all(), runs: [], workerAssignments: r.assignments(),
      sessions: [session({ id: worker, stopped: true, stateSince: now })] });
    expect(chatPlan(snapshot(results), origin)?.steps[0]?.word).toBe('Unconfirmed');
    const linked = await restorePlanResults(plans, results, dir, () => dir);
    const push = vi.fn();
    await notes.restoreResults(linked, push);
    expect(deps.changed).toHaveBeenCalledTimes(1);
    const again = await WorkerResults.open(file, deps);
    await again.recover();
    const relinked = await restorePlanResults(plans, again, dir, () => dir);
    const reopenedNotes = await ChatNotes.load(notesFile);
    await reopenedNotes.restoreResults(relinked, push);
    expect(again.outcome('run-next')).toBe('finished');
    expect(again.outcome('run-blocked')).toBe('blocked');
    const snap = snapshot(again);
    const view = planView(plan, snap);
    expect(view.steps.map(s => s.word)).toEqual(['Merged to main', 'Unconfirmed', 'Unconfirmed', 'Stopped', 'Blocked']);
    expect(planText(view)).toContain('Changed · verified · Merged to main');
    expect(boardPlanViews(snap, now).get(origin)).toEqual(view);
    expect(chatPlan(snap, origin)).toEqual(view);
    expect(plans.get(origin)).toBe(plan);
    expect(push).toHaveBeenCalledTimes(1);
    expect(reopenedNotes.of(origin)).toMatchObject([{ id: 'worker-result-run-next', level: 'info', text: 'Worker result · finished\nChanged · verified · Merged to main' }]);
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.post).not.toHaveBeenCalled();
    expect(deps.changed).toHaveBeenCalledTimes(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('recovers only original coordinated turns across nested chat reuse and two restarts', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coordinated-'));
  try {
    const now = Date.now(), at = now - 20000;
    const origin = 'coordinator', worker = 'codex:worker';
    const keys = ['direct', 'run-after', 'other', 'stale', 'duplicate', 'interrupted', 'missing'];
    const plan: BoardPlan = { owner: origin, title: 'Checks', createdAt: at, updatedAt: now,
      steps: keys.map(id => ({ id, title: 'Verify build', chat: worker, linkedAt: at,
        ...(id === 'run-after' ? { queue: { id, after: ['dependency'], mode: 'all' as const } } : { assignmentId: id }) })) };
    const parent: BoardPlan = { owner: 'parent', title: 'Integration', createdAt: at, updatedAt: now,
      steps: [{ id: '5', title: 'Review', chat: origin, linkedAt: at }] };
    const plans = await PlanStore.load(null, now, [plan, parent]);
    const file = path.join(dir, 'receipts.json'), notesFile = path.join(dir, 'notes.json');
    await writeFile(file, JSON.stringify({ deliveries: keys.map(key => ({
      key, worker, origin, at, delivered: true, sent: true, superseded: true, outcome: 'unknown',
    })) }));
    const notes = await ChatNotes.load(notesFile);
    for (const key of keys) await notes.add(origin, 'Worker result · unknown', 'warn', { key, worker }).saved;
    const db = new DatabaseSync(path.join(dir, 'thread_history_1.sqlite'));
    db.exec('CREATE TABLE thread_items(thread_id, turn_id, rollout_ordinal INTEGER, item_type, item_json, item_id, created_at_ms); CREATE TABLE thread_turns(thread_id,turn_id,started_at,completed_at,status,final_agent_item_id)');
    const insert = db.prepare('INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)');
    const finish = db.prepare('INSERT INTO thread_turns VALUES (?,?,?,?,?,?)');
    for (const [i, key] of [...keys, 'duplicate', 'fresh'].entries()) {
      const turn = 't' + i, start = key === 'stale' ? at - 1000 : at + i * 1000;
      let n = i * 10;
      const put = (kind: string, item: object) => insert.run('worker', turn, ++n, kind, JSON.stringify(item), String(n), start);
      const prompt = (text: string) => put('userMessage', { clientId: 'local-' + n, content: [{ text }] });
      prompt(markSubmission('Verify build', key));
      prompt('<!-- agent-canvas:brief {"from":"agent"} -->\nAdditional context');
      if (key === 'other') prompt('Do a different task');
      put('commandExecution', { command: 'npm test', exitCode: 0 });
      if (key === 'run-after') put('commandExecution', { command: 'cat > "$W/check.py"', exitCode: 0 });
      put('agentMessage', { text: 'Outcome: Changed · verified', phase: 'final_answer' });
      finish.run('worker', turn, Math.floor(start / 1000), Math.floor(start / 1000) + 2,
        key === 'interrupted' ? 'interrupted' : 'completed', key === 'missing' ? null : String(n));
    }
    db.close();
    const deps = { changed: vi.fn(), read: vi.fn(), post: vi.fn() }, push = vi.fn();
    for (let pass = 0; pass < 2; pass++) {
      const results = await WorkerResults.open(file, deps);
      await results.recover();
      const linked = await restorePlanResults(plans, results, dir, () => dir);
      const restored = await ChatNotes.load(notesFile);
      await restored.restoreResults(linked, push, id => plans.get(id));
      const ctx = { plans: plans.all(), sessions: [session({ id: origin, state: 'idle', stateSince: now })], workerAssignments: linked };
      expect(planView(plan, ctx).steps.map(s => s.word)).toEqual(['Done', 'Needs check', ...Array(5).fill('Unconfirmed')]);
      expect(planView(parent, ctx).steps[0]?.word).toContain('1 of 7');
      expect(restored.of(origin)).toHaveLength(keys.length);
      expect(restored.of(origin)[1]?.text).toContain('Needs check');
      expect(plans.get(origin)).toBe(plan);
    }
    expect(push).toHaveBeenCalledTimes(2);
    expect(deps.changed).toHaveBeenCalledTimes(1);
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.post).not.toHaveBeenCalled();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
