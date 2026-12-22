import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { markBrief } from '../../shared/brief.ts';
import { markSubmission } from '../../shared/operations.ts';
import { planView, stepStatus, type BoardPlan } from '../../shared/plans.ts';
import type { WorkerAssignment } from '../../shared/types.ts';
import { boardPlanViews, chatPlan } from '../../web/src/plans/boardPlans.ts';
import { session } from '../../web/src/testSession.ts';
import { restoreDispatchLinks } from './dispatchHistory.ts';
import { PlanStore } from './store.ts';

const owner = 'codex:owner', origin = 'codex:project', worker = 'codex:builder', verifier = 'codex:verifier';
const op = (chat: string, client: string) => ({ chat, title: 'Package', id: JSON.stringify([chat, client]) });
const assignment: WorkerAssignment = { id: 'delivery', worker, origin, operation: op(origin, 'build'), at: 111000,
  outcome: 'finished', superseded: true, evidence: { completedAt: 150000, outcome: { kind: 'verified', declared: true } } };
const plan: BoardPlan = { owner, title: 'Ship', createdAt: 101000, updatedAt: 120000, operation: op(owner, 'post'),
  steps: [
    { id: '1', title: 'Package', chat: origin, linkedAt: 104000 },
    { id: '2', title: 'Verify package', chat: verifier, linkedAt: 120000 },
    { id: '3', title: 'Verify handoff' },
  ] };
const sessions = [session({ id: worker, state: 'working' }),
  session({ id: origin, stateSince: 300000, outcome: { kind: 'blocked', declared: true } }),
  session({ id: verifier, stateSince: 300000, outcome: { kind: 'verified', declared: true } })];

async function fixture(extra: (db: DatabaseSync) => void, check: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'plan-dispatch-'));
  try {
    const db = new DatabaseSync(path.join(dir, 'thread_history_1.sqlite'));
    db.exec('CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,item_id,item_json); CREATE TABLE thread_turns(thread_id,turn_id,started_at,completed_at,status,first_user_item_id,final_agent_item_id)');
    const add = (chat: string, turn: string, n: number, type: string, item: unknown) =>
      db.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)').run(chat.slice(6), turn, n, type, n, JSON.stringify(item));
    const turn = (chat: string, id: string, start: number, end: number, text: string, answer = 'Outcome: Planned only') => {
      db.prepare('INSERT INTO thread_turns VALUES(?,?,?,?,?,?,?)').run(chat.slice(6), id, start, end, 'completed', 1, 99);
      add(chat, id, 1, 'userMessage', { clientId: id, content: [{ text }] });
      add(chat, id, 99, 'agentMessage', { text: answer });
    };
    const tool = (chat: string, id: string, n: number, name: string, args: object, text: string) =>
      add(chat, id, n, 'dynamicToolCall', { status: 'completed', success: true, tool: name, arguments: args, contentItems: [{ text }] });
    const brief = (text: string) => markBrief(text, { from: 'agent' });
    turn(owner, 'post', 100, 130, 'Ship');
    tool(owner, 'post', 2, 'set_plan', { title: 'Ship', steps: plan.steps }, 'Plan "Ship"');
    tool(owner, 'post', 3, 'start_task', { step: '1', prompt: 'Build' },
      'Handed the task to the project orchestrator for /project. Its chat id is codex:project.\nStep 1 of your plan now follows this chat.');
    tool(owner, 'post', 4, 'link_sessions', { to: verifier, after: [worker], prompt: 'Check' }, 'Worker now waits (run run-check); its queued prompt is sent');
    tool(owner, 'post', 5, 'update_plan', { steps: [{ id: '2', chat: verifier }] }, 'Plan "Ship"');
    tool(owner, 'post', 6, 'start_task', { step: '3', after: [verifier], prompt: 'Verify', handOff: true },
      'Queued the task for /project as run run-end: it goes to the project orchestrator');
    turn(origin, 'build', 104, 119, brief('Build'));
    tool(origin, 'build', 2, 'create_chat', { step: '1' }, worker + '\nStep 1 of your plan now follows this chat.');
    turn(worker, 'work', 111, 151, markSubmission('Build', 'delivery'), 'Outcome: Changed · verified');
    turn(verifier, 'check', 155, 170, brief('Check'), 'Outcome: Changed · verified');
    add(verifier, 'check', 3, 'commandExecution', { command: 'npm test', exitCode: 0, status: 'completed' });
    turn(origin, 'end', 175, 180, brief('Verify\n\nUpstream result from worker: ok'), 'Outcome: Blocked');
    turn(origin, 'other', 201, 250, brief('Upgrade'), 'Outcome: Changed · verified · installed v2.0.0');
    extra(db);
    db.close();
    await check(dir);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

it('recovers the original operation and both retired waits, independent of reuse, reload and unrelated turns', async () => {
  await fixture(() => {}, async dir => {
    const file = path.join(dir, 'plans.json');
    await writeFile(file, JSON.stringify({ version: 1, plans: [plan] }));
    const store = await PlanStore.load(file, 301000);
    const workerAssignments = [assignment, { ...assignment, id: 'unrelated', operation: op(origin, 'other') }];
    await restoreDispatchLinks(store, workerAssignments, dir, []);
    const saved = store.get(owner)!;
    expect(saved.steps[0]).toMatchObject({ chat: origin, assignmentId: 'delivery', source: { worker, turn: 'work' } });
    expect(saved.steps[1]).toMatchObject({ queue: { id: 'run-check' }, source: { turn: 'check' } });
    expect(saved.steps[2]).toMatchObject({ chat: origin, queue: { id: 'run-end' }, source: { turn: 'end' } });
    await store.flush();
    const reopened = await PlanStore.load(file, 301000);
    const ctx = { plans: reopened.all(), sessions, workerAssignments, appVersion: '2.0.0' };
    const board = boardPlanViews(ctx, 301000).get(owner);
    expect(board).toEqual(chatPlan(ctx, owner));
    expect(board!.steps.map(s => s.status)).toEqual(['done','done','blocked']);
    await restoreDispatchLinks(reopened, workerAssignments, dir, []);
    expect(reopened.get(owner)).toEqual(saved);
    const wrong = { ...assignment, operation: op(origin, 'other') };
    expect(stepStatus(saved.steps[0]!, { sessions, workerAssignments: [wrong] }, 0, owner).word).toBe('Unconfirmed');
    for (const outcome of ['stopped','interrupted','blocked'] as const) {
      expect(stepStatus(saved.steps[0]!, { sessions, workerAssignments: [{ ...assignment, outcome }] }, 0, owner).word.toLowerCase()).toBe(outcome);
    }
  });
});

it.each([
  "DELETE FROM thread_items WHERE turn_id='check' AND item_type='commandExecution'",
  "UPDATE thread_items SET item_json=json_set(item_json,'$.exitCode',1) WHERE item_type='commandExecution'",
  "UPDATE thread_items SET item_json=json_set(item_json,'$.status','interrupted') WHERE item_type='commandExecution'",
  "INSERT INTO thread_items VALUES('verifier','check',4,'fileChange',4,'{}')",
])('never upgrades missing, failed, interrupted or stale checks (%s)', async sql => {
  await fixture(db => db.exec(sql), async dir => {
    const store = await PlanStore.load(null, 301000, [plan]);
    await restoreDispatchLinks(store, [assignment], dir, []);
    expect(planView(store.get(owner)!, { sessions, workerAssignments: [assignment] }).steps[1]!.word).toBe('Needs check');
  });
});

it('rejects an ambiguous retired run, wrong marked turn, interrupted provider turn and newer explicit links', async () => {
  await fixture(db => db.exec(`
    UPDATE thread_items SET item_json=replace(item_json,'delivery','unrelated') WHERE turn_id='work';
    UPDATE thread_turns SET status='interrupted' WHERE turn_id='check';
    UPDATE thread_items SET item_json=(SELECT item_json FROM thread_items WHERE turn_id='end' AND item_id=1) WHERE turn_id='other' AND item_id=1;
  `), async dir => {
    const store = await PlanStore.load(null, 301000, [plan]);
    await restoreDispatchLinks(store, [assignment], dir, []);
    expect(store.get(owner)!.steps.every(s => !s.source)).toBe(true);
    expect(store.get(owner)!.steps[2]!.chat).toBeUndefined();
    expect(planView(store.get(owner)!, { sessions, workerAssignments: [] }).done).toBe(0);
    const changed = { ...plan, steps: plan.steps.map(s => ({ ...s, chat: 'new-worker', linkedAt: 303000 })) };
    store.put(changed);
    await restoreDispatchLinks(store, [assignment], dir, []);
    expect(store.get(owner)).toEqual(changed);
  });
});

it('does not assign a previously nonexistent step from a successful queue response', async () => {
  await fixture(db => db.exec(`
    UPDATE thread_items SET item_json=json_remove(item_json,'$.arguments.steps[2]') WHERE turn_id='post' AND item_id=2;
    INSERT INTO thread_items VALUES('owner','post',7,'dynamicToolCall',7,
      '{"tool":"update_plan","arguments":{"steps":[{"title":"Verify handoff"}]},"status":"completed","success":true,"contentItems":[{"text":"Plan"}]}');
  `), async dir => {
    const store = await PlanStore.load(null, 301000, [plan]);
    await restoreDispatchLinks(store, [assignment], dir, []);
    expect(store.get(owner)!.steps[2]).toEqual(plan.steps[2]);
  });
});
