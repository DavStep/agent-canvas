// Canvas-agent dispatches made before start_task kept its queue link. Reconstruct
// only explicit tool calls in the posting thread, never by matching task titles.
import { readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { readBrief, withSummary } from '../../shared/brief.ts';
import { submissionKey } from '../../shared/operations.ts';
import { turnFacts, turnOutcome } from '../../shared/outcome.ts';
import type { BoardPlan, PlanStep } from '../../shared/plans.ts';
import type { QueuedRun } from '../../shared/runs.ts';
import type { WorkerAssignment } from '../../shared/types.ts';
import { databasePath, OUTCOME_FIELDS, OUTCOME_STEPS, outcomeStep } from '../adapter/codex.ts';
import type { PlanStore } from './store.ts';

interface Turn {
  chat: string; id: string; operation: string; start: number; end: number; status: string; prompt: string;
}
interface Call {
  turn: Turn; tool: string; result: string;
  args: { step?: string; steps?: { id?: string; chat?: string | null }[]; to?: string; prompt?: string;
    after?: string[]; mode?: 'any' | 'all'; afterMode?: 'any' | 'all'; summary?: string; handOff?: boolean };
}
const only = <T>(rows: T[]) => rows.length === 1 ? rows[0] : undefined;
const within = (t: Turn, at: number) => t.start <= at && at < t.end;

function history(db: DatabaseSync) {
  const cache = new Map<string, Turn[]>();
  function turns(chat: string): Turn[] {
    if (!chat.startsWith('codex:')) return [];
    const known = cache.get(chat);
    if (known) return known;
    const rows = db.prepare(`SELECT t.turn_id, t.started_at, t.completed_at, t.status,
      json_extract(i.item_json,'$.clientId') client, substr(json_extract(i.item_json,'$.content[0].text'),1,16384) prompt
      FROM thread_turns t JOIN thread_items i ON i.thread_id=t.thread_id AND i.turn_id=t.turn_id
      AND i.item_id=t.first_user_item_id AND i.item_type='userMessage'
      WHERE t.thread_id=? ORDER BY t.started_at DESC LIMIT 96`).all(chat.slice(6));
    const result = rows.flatMap(r => typeof r.client === 'string' && typeof r.prompt === 'string' ? [{
      chat, id: String(r.turn_id), operation: JSON.stringify([chat, r.client]), prompt: r.prompt, status: String(r.status),
      start: Number(r.started_at) * 1000, end: r.completed_at === null ? Infinity : (Number(r.completed_at) + 1) * 1000,
    }] : []);
    cache.set(chat, result);
    return result;
  }
  function calls(turn: Turn): Call[] {
    const rows = db.prepare(`SELECT json_extract(item_json,'$.tool') tool, json_extract(item_json,'$.arguments') args,
      substr(json_extract(item_json,'$.contentItems[0].text'),1,4096) result FROM thread_items
      WHERE thread_id=? AND turn_id=? AND item_type='dynamicToolCall' AND json_extract(item_json,'$.success')=1
      AND json_extract(item_json,'$.status')='completed' AND json_extract(item_json,'$.tool')
        IN ('set_plan','update_plan','start_task','link_sessions','continue_chat','create_chat')
      ORDER BY rollout_ordinal LIMIT 129`).all(turn.chat.slice(6), turn.id);
    if (rows.length > 128) throw new RangeError('Incomplete plan dispatch history');
    return rows.flatMap(r =>
      typeof r.args === 'string' && typeof r.result === 'string' ?
        [{ turn, tool: String(r.tool), args: JSON.parse(r.args), result: r.result }] : []);
  }
  function completion(turn: Turn, id: string) {
    if (turn.status !== 'completed' || !Number.isFinite(turn.end)) return;
    const args = [turn.chat.slice(6), turn.id];
    const final = db.prepare(`SELECT substr(json_extract(i.item_json,'$.text'),1,8192) answer, i.rollout_ordinal n
      FROM thread_turns t JOIN thread_items i ON i.thread_id=t.thread_id AND i.turn_id=t.turn_id
      AND i.item_id=t.final_agent_item_id AND i.item_type='agentMessage' WHERE t.thread_id=? AND t.turn_id=?
      AND (SELECT count(*) FROM thread_items u WHERE u.thread_id=t.thread_id AND u.turn_id=t.turn_id
        AND u.item_type='userMessage')=1`).get(...args);
    if (typeof final?.answer !== 'string') return;
    const rows = db.prepare(`${OUTCOME_FIELDS} WHERE thread_id=? AND turn_id=? AND rollout_ordinal<?
      AND item_type IN ('commandExecution','fileChange','mcpToolCall','dynamicToolCall')
      ORDER BY rollout_ordinal LIMIT ${OUTCOME_STEPS + 1}`).all(...args, final.n!);
    if (rows.length > OUTCOME_STEPS) return;
    const steps = rows.map(outcomeStep);
    const outcome = turnOutcome(final.answer, steps);
    if (outcome) return { id, completedAt: turn.end - 1000, outcome, checked: turnFacts(steps).checked };
  }
  return { turns, calls, completion };
}

function dispatched(call: Call, t: Turn) {
  const { prompt, summary, handOff } = call.args;
  if (!prompt || t.start < call.turn.start || readBrief(t.prompt).mark?.from !== 'agent') return false;
  const body = readBrief(t.prompt).body;
  const task = withSummary(prompt, summary);
  return handOff ? body.startsWith(task + '\n\nUpstream result from ') :
    body === task || body.startsWith(task + '\n\n## Project knowledge (') || body.startsWith(task + '\n\nRequested worker settings: ');
}

function recover(plan: BoardPlan, plans: readonly BoardPlan[], h: ReturnType<typeof history>, assignments: readonly WorkerAssignment[], runs: readonly QueuedRun[]) {
  const timeline = h.turns(plan.owner).filter(t => t.start <= plan.updatedAt && t.end > plan.createdAt).reverse();
  const posting = only(timeline.filter(t => t.operation === plan.operation?.id && within(t, plan.createdAt)));
  if (!posting) return;
  const calls = timeline.slice(timeline.indexOf(posting)).flatMap(h.calls);
  const sets = calls.filter(c => c.tool === 'set_plan');
  if (only(sets)?.turn !== posting || calls.some(c => c.tool === 'update_plan' && 'clear' in c.args && c.args.clear)) return;
  const posted = sets[0]!;
  const log = calls.slice(calls.indexOf(posted) + 1);
  // New steps are appended with sequential ids. The old queued path
  // accepted even a nonexistent step, so today's id alone isn't proof.
  function existed(id: string, at: Call) {
    let count = posted.args.steps?.length ?? 0;
    for (const c of log) {
      if (c === at) return Number(id) >= 1 && Number(id) <= count;
      if (c.tool === 'update_plan') count += c.args.steps?.filter(s => !s.id).length ?? 0;
    }
    return false;
  }
  const direct = (c: Call) => c.tool === 'start_task' && c.args.step && c.result.endsWith('Step ' + c.args.step + ' of your plan now follows this chat.')
    ? /^Handed the task[^\n]*? to the project orchestrator for (.+)\. Its chat id is (codex:[\w-]+)\./.exec(c.result) : null;
  const linked = (step: PlanStep) => log.filter(c => c.tool === 'update_plan' && c.args.steps?.some(s => s.id === step.id && s.chat !== undefined));

  function restore(step: PlanStep): PlanStep {
    if (step.set || step.assignmentId || step.source) return step;
    const edit = linked(step).at(-1);
    if (edit && edit.args.steps?.find(s => s.id === step.id)?.chat !== step.chat) return step;
    const tasks = log.filter(c => c.tool === 'start_task' && c.args.step === step.id);
    const task = tasks.at(-1);
    // link_sessions alone does not name a step. Require an explicit subsequent
    // update in the very same owner turn, including when the chat did not change.
    const links = edit ? log.slice(0, log.indexOf(edit)).filter(c => c.turn === edit.turn &&
      c.tool === 'link_sessions' && c.args.to === step.chat && c.args.prompt) : [];
    if (links.length > 1) return step;
    const link = links[0];
    const call = link ?? task;
    if (call && !existed(step.id, call)) return step;
    if (call?.args.after?.length) {
      const match = link ? /\(run (run-[\w-]+)\); its queued prompt/.exec(call.result)
        : /^Queued the task for (.+) as run (run-[\w-]+):/.exec(call.result);
      const id = match?.at(-1);
      if (!id || (step.queue && step.queue.id !== id) || (!link && !step.queue && (step.chat || edit || tasks.length !== 1))) return step;
      const queue = { id, after: call.args.after, mode: call.args.afterMode ?? call.args.mode ?? 'all' };
      const run = runs.find(r => r.id === id);
      if (run && (run.createdAt < plan.createdAt || run.by !== 'agent' || run.prompt !== withSummary(call.args.prompt!, call.args.summary)
        || (link ? run.target.kind !== 'session' || run.target.id !== step.chat : run.target.kind !== 'handoff' || run.target.cwd !== match![1]))) return step;
      if (run) {
        queue.after = run.after;
        queue.mode = run.mode;
      }
      const at = run?.createdAt ?? Math.max(plan.createdAt, call.turn.start, step.linkedAt ?? 0);
      if (run && run.state !== 'started') return step.queue ? step : { ...step, linkedAt: at, chat: step.chat ?? 'plan:' + id, queue };
      // Older handoffs did not keep run -> session. A successful dispatch to
      // this exact project in the same turn supplies its orchestrator identity.
      const targets = new Set(log.flatMap(c => {
        const m = direct(c);
        return m && c.turn === call.turn && m[1] === match![1] ? [m[2]!] : [];
      }));
      const chat = step.chat ?? run?.startedId ?? only([...targets]);
      if (!chat || chat.startsWith('plan:') || (run?.startedId && run.startedId !== chat)) return step;
      const candidates = h.turns(chat).filter(t => t.start + 1000 > at && dispatched(call, t));
      const marked = candidates.filter(t => submissionKey(t.prompt) === id);
      // An unmarked historical prompt must have one possible submission and
      // one possible destination turn. Never borrow a different run's marker.
      const matching = log.filter(c => c.tool === call.tool && c.args.prompt === call.args.prompt);
      const turn = marked.length ? only(marked) : matching.length === 1 && candidates.length === 1 &&
        !submissionKey(candidates[0]!.prompt) ? candidates[0] : undefined;
      if (!turn) return step;
      const queued = h.completion(turn, id);
      // A coordinator can finish its posting turn while its own plan is
      // still running. Never freeze that acknowledgement as the result.
      if (queued && queued.outcome.kind !== 'blocked' && h.calls(turn).some(c =>
        c.tool === 'set_plan' || c.tool === 'create_chat' || c.tool === 'continue_chat')) return step;
      if (!queued) return step.queue ? step : { ...step, queue, chat, linkedAt: at };
      return { ...step, chat, queue, linkedAt: at, source: { origin: plan.owner, operation: call.turn.operation, worker: chat, turn: turn.id, queued } };
    }
    if (!step.chat || step.queue) return step;
    const coordinator = task ? direct(task)?.[2] : plan.owner;
    if (!coordinator || (task && (step.linkedAt ?? 0) < task.turn.start)) return step;
    const dispatch = task ? only(h.turns(coordinator).filter(t => dispatched(task, t) && t.start < task.turn.end + 2000)) : posting;
    if (!dispatch || !['completed','inProgress'].includes(dispatch.status)) return step;
    // A coordinator's multi-worker operation must keep its own rollup, even
    // while only the first receipt is available.
    const a = only(assignments.filter(a => a.origin === coordinator && a.operation?.id === dispatch.operation &&
      (step.chat === coordinator || step.chat === a.worker)));
    if (!a || !within(dispatch, a.at) || (!edit && step.chat !== coordinator)) return step;
    if (step.chat === coordinator) {
      if (dispatch.status !== 'completed') return step;
      if (h.completion(dispatch, a.id)?.outcome.kind === 'blocked') return step;
      const nested = plans.find(p => p.owner === coordinator && p.operation?.id === dispatch.operation);
      if (nested && new Set(nested.steps.map(s => s.chat)).size !== 1) return step;
      const delegated = h.calls(dispatch).filter(c => c.tool === 'continue_chat' || c.tool === 'create_chat');
      const ack = only(delegated)?.result.split('\n')[0];
      if (!ack || !(ack === a.worker || ack.endsWith('(' + a.worker + ').'))) return step;
    }
    if (!task && (!edit || edit.turn !== posting || !plan.steps.some(s => s.assignmentId === a.id && s.chat === a.worker))) return step;
    const marked = only(h.turns(a.worker).filter(t => submissionKey(t.prompt) === (a.attemptId ?? a.id)));
    if (!marked || marked.start + 1000 < a.at || (a.evidence && (marked.status !== 'completed' || !within(marked, a.evidence.completedAt)))) return step;
    return { ...step, assignmentId: a.id, linkedAt: Math.max(plan.createdAt, step.linkedAt ?? 0, a.at),
      source: { origin: coordinator, operation: dispatch.operation, worker: a.worker, turn: marked.id } };
  }
  const steps = plan.steps.map(restore);
  if (steps.some((s, i) => s !== plan.steps[i])) return { ...plan, steps };
}

export async function restoreDispatchLinks(store: PlanStore, assignments: readonly WorkerAssignment[], home: string,
  runs: readonly QueuedRun[], changed?: ReadonlySet<string>) {
  const plans = store.all().filter(p => p.operation?.chat === p.owner && p.owner.startsWith('codex:') &&
    (!changed || changed.has(p.owner) || p.steps.some(s => s.chat && changed.has(s.chat))) &&
    p.steps.some(s => !s.set && !s.assignmentId && !s.source));
  if (!plans.length) return;
  const file = databasePath(home, await readdir(home), 'thread_history');
  if (!file) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (!db.prepare('PRAGMA table_info(thread_turns)').all().some(c => c.name === 'first_user_item_id')) return;
    const h = history(db);
    for (const plan of plans) {
      try {
        const next = recover(plan, store.all(), h, assignments, runs);
        if (next && store.get(plan.owner) === plan) store.put(next);
      } catch (error) {
        // A partial or malformed transcript must not invalidate another plan.
        if (!(error instanceof RangeError || error instanceof TypeError || error instanceof SyntaxError)) throw error;
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  } finally { db.close(); }
}
