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
