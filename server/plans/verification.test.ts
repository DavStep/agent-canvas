import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { markSubmission } from '../../shared/operations.ts';
import { planView, type BoardPlan } from '../../shared/plans.ts';
import { boardPlanViews, chatPlan } from '../../web/src/plans/boardPlans.ts';
import { ChatNotes, verificationNotice } from '../chatNotes.ts';
import { WorkerResults } from '../agent/workerResults.ts';
import { assignmentEvidence } from '../agent/assignmentEvidence.ts';
import { restorePlanResults } from './legacyQueue.ts';
import { PlanStore } from './store.ts';
import { linkStep } from './tools.ts';

it('restores a downgraded queued verification from its marked turn only and follows a fresh verification retry', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'verify-receipts-'));
  try {
    const origin = 'owner', worker = 'codex:w', now = Date.now(), end = Math.floor(now / 1000);
    const title = 'Verify combined performance, visuals and interactions before merging';
    const keys = ['run-original', 'run-failed', 'run-stale', 'run-missing'];
    const plan: BoardPlan = { owner: origin, title: 'Performance', createdAt: now, updatedAt: now,
      steps: keys.map(id => ({ id, title, chat: worker, queue: { id, after: ['board', 'chat'], mode: 'all' } })) };
    const plans = await PlanStore.load(null, now, [plan]);
    const file = path.join(dir, 'results.json'), notices = path.join(dir, 'notes.json');
    const db = new DatabaseSync(path.join(dir, 'thread_history_1.sqlite'));
    db.exec('CREATE TABLE thread_items(thread_id, turn_id, rollout_ordinal INTEGER, item_type, item_json, item_id); CREATE TABLE thread_turns(thread_id,turn_id,started_at,completed_at,status,final_agent_item_id)');
    const insert = db.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?)');
    const answer = 'Outcome: Changed · verified · merged to main';
    const helper = (file: string) => `/bin/zsh -lc 'export D="$AGENT_CANVAS_ARTIFACTS/inbox/results"
export T=/private/tmp/measure.XyZ123
cat > "$T/${file}.py" <<'"'PY'
d = os.environ['D']
print("npm test ${'x'.repeat(2500)}")
PY
git status -sb'`;
    let n = 0;
    for (const id of [...keys, 'ack', 'other']) {
      const put = (kind: string, item: object) => insert.run('w', id, ++n, kind, JSON.stringify(item), String(n));
      const run = (command: string, exitCode = 0) => put('commandExecution', { command, exitCode, status: exitCode ? 'failed' : 'completed' });
      put('userMessage', { content: [{ text: id === 'ack' ? 'checked' : markSubmission(title, id) }] });
      if (id !== 'ack') {
        run('git merge --ff-only topic');
        if (id !== 'run-missing') run('npm test', 1);
        if (id !== 'run-failed' && id !== 'run-missing') run('set -e; npm test -- --maxWorkers=3; tail -9 tests.log');
        run(helper('report'));
        run(helper('finish') + (id === 'run-stale' ? '\ncat > app.ts' : ''));
      }
      put('agentMessage', { phase: 'final_answer', text: id === 'ack' ? 'Outcome: Answer only\nAcknowledged.' : answer });
      db.prepare('INSERT INTO thread_turns VALUES (?,?,?,?,?,?)').run('w', id, end - 5, end, 'completed', String(n));
    }
    db.close();
    const notes = await ChatNotes.load(notices);
    const deliveries = keys.map(key => ({ key, worker, origin, at: now - 10000, delivered: true, sent: true,
      superseded: true, outcome: 'finished', evidence: assignmentEvidence(answer, [], now - 1000) }));
    await writeFile(file, JSON.stringify({ deliveries }));
    for (const key of keys) await notes.add(origin, 'Worker result · finished\n' + answer, 'info', { key, worker }).saved;
    const deps = { post: vi.fn(), read: vi.fn(), changed: vi.fn() };
    const results = await WorkerResults.open(file, deps);
    const snapshot = (r: WorkerResults) => ({ sessions: [], plans: plans.all(), workerAssignments: r.assignments() });
    expect(planView(plan, snapshot(results)).done).toBe(0);
    const push = vi.fn();
    const restore = async (r: WorkerResults, chat: ChatNotes) => {
      await r.recover();
      const linked = await restorePlanResults(plans, r, dir, () => dir);
      await chat.restoreResults(linked, push, owner => plans.get(owner));
    };
    await restore(results, notes);
    const reopened = await WorkerResults.open(file, deps);
    const saved = await ChatNotes.load(notices);
    await restore(reopened, saved);
    const snap = snapshot(reopened);
    const view = planView(plan, snap);
    expect(view.steps.map(s => s.word)).toEqual(['Merged to main', 'Needs check', 'Needs check', 'Needs check']);
    expect(chatPlan(snap, origin)).toEqual(view);
    expect(boardPlanViews(snap, now).get(origin)).toEqual(view);
    expect(saved.of(origin).map(n => n.level)).toEqual(['info', 'warn', 'warn', 'warn']);
    expect(saved.of(origin)[1]!.text).toContain('Retry verification on this step');
    expect(saved.of(origin)[1]!.text).not.toContain('Changed · verified');
    expect(push).toHaveBeenCalledTimes(3);
    expect(deps.changed).toHaveBeenCalledTimes(1);
    expect(deps.post).not.toHaveBeenCalled();
    expect(deps.read).not.toHaveBeenCalled();
    const api = { get: () => plans.get(origin), put: (p: BoardPlan) => plans.put(p), remove: vi.fn(), context: () => snap, now: () => now };
    const retry = { id: 'retry', origin, worker, at: now, outcome: 'finished' as const,
      evidence: assignmentEvidence('Outcome: Answer only\nRechecked the merged revision.', [{ kind: 'command', text: 'npm test', ok: true }], now) };
    const ctx = { ...snap, workerAssignments: [...snap.workerAssignments, retry] };
    expect(planView(plan, ctx).done).toBe(1);
    linkStep(api, origin, 'run-failed', worker, now, undefined, retry.id);
    const next = plans.get(origin)!;
    expect(next.steps[1]?.queue).toBeUndefined();
    expect(verificationNotice(next, snap.workerAssignments[1])).toBeUndefined();
    expect(planView(next, ctx).steps[1]).toMatchObject({ status: 'done', word: 'Checks passed' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('keeps a failed or missing retry open despite a claimed pass and warns the initiating chat', () => {
  const plan: BoardPlan = { owner: 'o', title: 'Review', createdAt: 1, updatedAt: 2,
    steps: [{ id: '3', title: 'Verify changes', chat: 'w', assignmentId: 'retry' }] };
  const answer = 'Outcome: Changed · verified · merged to main\nTests passed.';
  for (const ok of [false, null] as const) {
    const evidence = assignmentEvidence(answer, [{ kind: 'command', text: 'npm test', ok }], 5);
    const receipt = { id: 'retry', worker: 'w', origin: 'o', outcome: 'finished' as const, at: 3, evidence };
    expect(planView(plan, { sessions: [], workerAssignments: [receipt] }).done).toBe(0);
    expect(verificationNotice(plan, receipt, answer)).toContain('Step 3 · Needs check');
    expect(verificationNotice(plan, receipt, answer)).not.toContain('Tests passed');
    expect(verificationNotice(plan, { ...receipt, origin: 'other' })).toBeUndefined();
  }
});
