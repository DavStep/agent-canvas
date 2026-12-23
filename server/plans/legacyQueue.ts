// Before plans retained queue metadata, continue_chat still returned the run, its exact
// prerequisites and the step link in one tool acknowledgement. Only accept that result
// when the durable delivery and the step's destination and link time agree.
import { stepNeeds, type BoardPlan, type PlanStep } from '../../shared/plans.ts';
import type { WorkerAssignment } from '../../shared/types.ts';
import type { WorkerResults } from '../agent/workerResults.ts';
import { codexRolloutPath, legacyAssignmentDetails } from '../adapter/codex.ts';
import { readWindow } from '../adapter/transcript.ts';
import type { PlanStore } from './store.ts';

export function recoverQueueLinks(plan: BoardPlan, deliveries: readonly WorkerAssignment[], log: string): BoardPlan {
  const records = new Map(deliveries.filter(a => a.origin === plan.owner).map(a => [a.id, a]));
  const found = new Map<string, PlanStep['queue']>();
  for (const line of log.split('\n')) {
    if (line.length > 32768 || !line.includes('of your plan now follows this chat.')) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const p = record?.payload;
    if (record?.type !== 'response_item' || !['custom_tool_call_output', 'function_call_output'].includes(p?.type)) continue;
    const blocks = Array.isArray(p.output) ? p.output : [{ text: p.output }];
    for (const block of blocks) {
      if (typeof block?.text !== 'string') continue;
      const match = /^Queued for [^\n]+ \(([^,\s]+), run (run-[\w-]+)\): it starts by itself once (.+) finished\.\nStep (\S+) of your plan now follows this chat\.$/.exec(block.text);
      if (!match) continue;
      const [, chat, run, clause, id] = match;
      const step = plan.steps.find(s => s.id === id && s.chat === chat);
      const at = Date.parse(record.timestamp);
      if (!step?.linkedAt || step.queue || !Number.isFinite(at) || Math.abs(at - step.linkedAt) > 5000 || records.get(run!)?.worker !== chat) continue;
      const mode = clause!.startsWith('the first of ') ? 'any' : 'all';
      const after = clause!.replace(/^the first of /, '').replace(/ have all$/, '').split(', ');
      if (after.every(k => /^[\w:.-]+$/.test(k))) found.set(step.id, { id: run!, after, mode });
    }
  }
  return found.size ? { ...plan, steps: plan.steps.map(s => found.has(s.id) ? { ...s, queue: found.get(s.id) } : s) } : plan;
}

/** One bounded background read per eligible older plan at startup, never on a snapshot or frame. */
export async function restoreLegacyPlanQueues(store: PlanStore, deliveries: WorkerAssignment[], home: string) {
  for (const plan of store.all()) {
    if (!plan.owner.startsWith('codex:')) continue;
    const legacy = deliveries.filter(a => a.origin === plan.owner && a.id.startsWith('run-') && !a.queue &&
      plan.steps.some(s => !s.queue && s.chat === a.worker && s.linkedAt && a.at >= s.linkedAt));
    if (!legacy.length) continue;
    const file = await codexRolloutPath(home, plan.owner.slice(6)).catch(() => null);
    if (!file) continue;
    const tail = await readWindow(file, 4 * 1024 * 1024).catch(() => '');
    const recovered = recoverQueueLinks(plan, legacy, tail);
    if (recovered !== plan && store.get(plan.owner) === plan) store.put(recovered);
  }
}

/** Recover links before selecting marked turns so one launch repairs both. The result
    store publishes the corrected snapshot without dispatching or reopening a chat. */
export async function restorePlanResults(store: PlanStore, results: WorkerResults, home: string, artifactDir: (id: string) => string) {
  const assignments = results.assignments();
  await restoreLegacyPlanQueues(store, assignments, home).catch(error => console.warn('Plan queue history unavailable', error));
  const linked = new Set<string>();
  const installs = new Set<string>();
  for (const a of assignments) {
    const plan = store.get(a.origin);
    for (const step of plan?.steps ?? []) {
      if (step.chat !== a.worker || (step.assignmentId ?? step.queue?.id) !== a.id) continue;
      linked.add(a.id);
      if (stepNeeds(step.title).stage === 'installed' && !a.evidence?.activation?.id) installs.add(a.attemptId ?? a.id);
    }
  }
  const attempts = assignments.map(a => a.attemptId ? { ...a, id: a.attemptId } : a);
  const keys = new Set(assignments.filter(a => linked.has(a.id)).map(a => a.attemptId ?? a.id));
  await results.restoreDetails(await legacyAssignmentDetails(home, attempts, keys, artifactDir, installs));
  return results.assignments().filter(a => linked.has(a.id));
}
