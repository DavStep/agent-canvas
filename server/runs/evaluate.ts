// What the queue should do now, decided from the runs and the cards alone (no clock or I/O of
// its own): each run's status and reason for the canvas and the tools, the runs to start now,
// and the sent runs whose lines can go. RunScheduler (scheduler.ts) acts on it.
import { failedStart } from './failure.ts';
import { stepResult } from '../../shared/workflows.ts';
import { completedReplacement, type WorkerTakeover } from '../../shared/takeover.ts';
import { capKey } from './capacity.ts';
import { folderOf } from '../activity.ts';
import { isInterrupted } from '../../shared/interruption.ts';
import {
  isPlanId, namesLine, planId, runOfPlan, targetNode, VIEW_PROMPT,
  type EdgeState, type QueuedRun, type RunView,
} from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import { stepStatus, type PlanContext } from '../../shared/plans.ts';
import { holdsTurn } from '../../shared/attention.ts';

/** A link made against a card that reads finished counts it as finished only after this long, so
    a turn the agent sent it a moment ago has time to show (the reader polls about every second). */
export const SETTLE_MS = 3000;
/** A session just sent a run counts as running for this long even before a poll shows it working. */
export const START_GRACE_MS = 15_000;
/** A sent run's line stays at most this long when its session never shows up. */
export const LOST_MS = 60 * 60 * 1000;

export type LinkedPlans = Pick<PlanContext, 'plans' | 'workerAssignments' | 'appVersion'>;
export interface EvalInput {
  linkedPlans?: LinkedPlans;
  takeovers?: readonly WorkerTakeover[];
  runs: readonly QueuedRun[];
  sessions: readonly SessionView[];
  maxRunning: Readonly<Record<string, number>>;
  projects?: ReadonlyMap<string, string>;
  /** The project orchestrator's card id for a folder, when it has one (a handoff's card). */
  orchestrator?(cwd: string): string | null;
  now: number;
}

export interface EvalResult {
  phases: Map<string, import('./waitTiming.ts').QueuePhase>;
  views: RunView[];
  /** Runs to send now, oldest first. */
  ready: string[];
  /** Sent runs whose session has finished with them and been looked at. */
  retire: string[];
}

/** A turn that ended on its own: idle, or a reply not looked at yet. */
export const finished = (s: SessionView): boolean => (s.state === 'idle' && s.rawStatus !== 'interrupted') || (s.state === 'needs_you' && s.need !== 'interrupted' && (s.need === 'reply' || s.askedInAnswer === true));

const nameOf = (s: SessionView | undefined, fallback: string): string => (s?.name.trim() ? s.name.trim() : fallback);

function plannedName(run: QueuedRun | undefined): string {
  if (!run) return 'a planned session';
  if (run.target.kind === 'new' && run.target.title) return run.target.title;
  const line = run.prompt.split('\n', 1)[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line || 'a planned session';
}

export function evaluate({ linkedPlans, runs, takeovers = [], sessions, maxRunning, projects, orchestrator, now }: EvalInput): EvalResult {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const runById = new Map(runs.map((r) => [r.id, r]));
  // Cards that wait themselves: they have not finished anything a downstream waits on.
  const waitingNodes = new Set(runs.filter((r) => r.state !== 'started').map(targetNode).filter((n): n is string => n !== null));
  // Sessions a run was just sent to, by when.
  const sentAt = new Map<string, { run: string; at: number }>();
  for (const r of runs) {
    if (r.state !== 'started' || !r.startedId) continue;
    const at = r.startedAt ?? 0;
    if (at >= (sentAt.get(r.startedId)?.at ?? 0)) sentAt.set(r.startedId, { run: r.id, at });
  }

  const name = (id: string): string => (isPlanId(id) ? plannedName(runById.get(runOfPlan(id))) : nameOf(byId.get(id), 'a session not on the canvas'));

  const folderByRun = new Map(takeovers.map(t => [t.run, t.folder]));
  const reserved = new Set(takeovers.filter(t => !t.target).map(t => t.source));
  const folderByTarget = new Map(takeovers.flatMap(t => t.target ? [[t.target, t.folder] as const] : []));
  const movedEdges = new Map<string, Map<string, WorkerTakeover>>();
  for (const t of takeovers) {
    for (const id of t.waits) {
      if (!runById.has(id)) continue;
      const edges = movedEdges.get(id) ?? new Map<string, WorkerTakeover>();
      edges.set(t.target ?? t.source, t);
      movedEdges.set(id, edges);
    }
  }

  const edgeState = (run: QueuedRun, from: string): EdgeState => {
    const transfer = movedEdges.get(run.id)?.get(from);
    if (reserved.has(from)) return 'interrupted';
    if (isPlanId(from)) return 'pending';
    const s = byId.get(from);
    if (!s) return 'pending';
    if (isInterrupted(s) || (s.state === 'idle' && s.rawStatus === 'interrupted')) return 'interrupted';
    if (s.state === 'working') return 'working';
    if (waitingNodes.has(from) || !finished(s)) return 'pending';
    const sent = sentAt.get(from);
    if (sent && sent.run !== transfer?.run && s.stateSince <= sent.at) return 'working';
    if (transfer) {
      if (!completedReplacement(s, transfer.dispatchAt!)) return 'pending';
      if (s.outcome?.kind === 'blocked' || stepResult(s.answerEnd ?? s.lastAnswer!)?.ok === false) return 'interrupted';
      return 'done';
    }
    // For a plan's own dependency, an idle card may belong to a different
    // prompt. Check the linked assignment too. Ordinary queue edges stay card-based.
    const plan = run.returnTo && linkedPlans?.plans?.find(p => p.owner === run.returnTo);
    if (plan && plan.steps.some(step => step.queue?.id === run.id)) {
      const upstream = plan.steps.filter(step => step.chat === from && (step.assignmentId || step.queue));
      if (upstream.length === 1) {
        const step = upstream[0]!;
        const receipt = linkedPlans?.workerAssignments?.find(a => a.origin === plan.owner && a.worker === from
          && a.id === (step.assignmentId ?? step.queue?.id));
        if (!receipt && step.assignmentId && step.set !== 'skipped') return 'pending';
        if (receipt) {
          const view = stepStatus(step, { ...linkedPlans, sessions, automatedOnly: true }, 0, plan.owner);
          if (view.status === 'failed' || view.status === 'blocked' || receipt.outcome === 'stopped') return 'interrupted';
          if (view.status !== 'done' && view.status !== 'skipped') return 'pending';
        }
      }
    }
    if (s.stateSince <= run.createdAt && now - run.createdAt < SETTLE_MS) return 'pending';
    return 'done';
  };

  const folderFor = (run: QueuedRun): string => {
    if (run.target.kind === 'session') {
      const s = byId.get(run.target.id);
      return s ? s.folder : '';
    }
    return folderByRun.get(run.id) ?? folderOf(run.target.cwd);
  };

  // Keep the display folder on RunView. Only capacity accounting uses project identity.
  const capacity = (cwd: string, label: string) => {
    const key = capKey(projects?.get(cwd) ?? cwd);
    return Object.hasOwn(maxRunning, key) ? key : label;
  };
  const capacityOf = (run: QueuedRun) => capacity(run.target.kind === 'session'
    ? byId.get(run.target.id)?.cwd ?? '' : run.target.cwd, folderFor(run));
  const cardCapacity = (s: SessionView) => capacity(s.cwd, folderByTarget.get(s.id) ?? s.folder);

  // Running per folder: working cards, runs being sent, and sessions sent one a moment ago.
  const running = new Map<string, Set<string>>();
  const count = (folder: string, key: string) => {
    const set = running.get(folder) ?? new Set<string>();
    set.add(key);
    running.set(folder, set);
  };
  for (const s of sessions) if (s.state === 'working') count(cardCapacity(s), s.id);
  for (const r of runs) {
    if (r.state === 'starting') count(capacityOf(r), r.target.kind === 'session' ? r.target.id : `run:${r.id}`);
    if (r.state === 'started' && r.startedId && now - (r.startedAt ?? 0) < START_GRACE_MS) {
      const s = byId.get(r.startedId);
      if (!s || s.stateSince <= (r.startedAt ?? 0)) count(s ? cardCapacity(s) : capacityOf(r), r.startedId);
    }
  }

  // Chats a run is being sent to, or was sent to a moment ago and that have not moved yet: one
  // send at a time, so two queued messages never land in the same turn.
  const claimed = new Set<string>();
  for (const r of runs) {
    if (r.target.kind !== 'session') continue;
    if (r.state === 'starting') claimed.add(r.target.id);
    if (r.state === 'started' && now - (r.startedAt ?? 0) < START_GRACE_MS) {
      const s = byId.get(r.target.id);
      if (s && s.stateSince <= (r.startedAt ?? 0)) claimed.add(r.target.id);
    }
  }
  // Each chat's queued messages in order, for their places in its queue.
  const places = new Map<string, number>();
  const placeOf = new Map<string, number>();
  for (const r of [...runs].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!r.message || r.state === 'started' || r.target.kind !== 'session') continue;
    const n = (places.get(r.target.id) ?? 0) + 1;
    places.set(r.target.id, n);
    placeOf.set(r.id, n);
  }

  const phases: EvalResult['phases'] = new Map();
  const views: RunView[] = [];
  const ready: string[] = [];
  const retire: string[] = [];
  for (const run of [...runs].sort((a, b) => a.createdAt - b.createdAt)) {
    const folder = folderFor(run);
    const edges = run.after.map((from) => ({ from, state: edgeState(run, from) }));
    const base = {
      ...(run.updateReview && { updateReview: run.updateReview }),
      id: run.id, ...(run.operation && { operation: run.operation }), ...(run.returnTo && { returnTo: run.returnTo }), ...(run.board ? { board: run.board } : {}), target: run.target, folder, edges, mode: run.mode, prompt: run.prompt.slice(0, VIEW_PROMPT), handOff: run.handOff,
      by: run.by, createdAt: run.createdAt,
      ...(run.attachments?.length || run.composer?.files?.length || run.composer?.noteId
        ? { attachmentNames: [...(run.composer?.noteId ? ['Canvas note'] : []),
          ...(run.attachments ?? []).map(a => a.name), ...(run.composer?.files ?? []).map(a => a.name)] } : {}),
      ...(run.startedAt !== undefined ? { startedAt: run.startedAt } : {}),
      ...(run.startedId !== undefined ? { startedId: run.startedId } : {}),
      ...(run.error !== undefined ? { error: run.error } : {}),
      ...(run.message ? { message: true as const, messageVersion: run.messageVersion ?? 0 } : {}),
      ...(run.messageDraft !== undefined && { editing: true as const }),
      ...(run.scheduled && { scheduled: run.scheduled }),
      ...(placeOf.has(run.id) ? { position: placeOf.get(run.id)! } : {}),
      ...(run.workflow ? { workflow: run.workflow } : {}),
    };
    const pendingNode = run.target.kind === 'session' ? run.target.id
      : run.target.kind === 'new' ? planId(run.id)
        : orchestrator?.(run.target.cwd) ?? null;

    if (run.state === 'started') {
      const s = run.startedId ? byId.get(run.startedId) : undefined;
      const at = run.startedAt ?? run.createdAt;
      // Done with it once its turn is over and has been looked at (or it never showed up).
      if (!run.board && ((s && s.state === 'idle' && s.stateSince > at) || (!s && now - at > LOST_MS))) retire.push(run.id);
      views.push({ ...base, node: run.startedId ?? pendingNode, status: 'started', reason: run.message ? 'Delivered' : `Started after ${namesLine(run.after.map(name), run.mode) || 'its queue'}` });
      continue;
    }
    if (run.state === 'starting') {
      views.push({ ...base, node: pendingNode, status: 'starting', reason: 'Starting…' });
      continue;
    }
    if (run.messageDraft !== undefined) {
      views.push({ ...base, node: pendingNode, status: 'waiting', reason: 'Editing queued message' });
      continue;
    }
    if (run.state === 'failed') {
      views.push({ ...base, node: pendingNode, status: 'blocked', failure: failedStart(run, runs, takeovers, pendingNode ? byId.get(pendingNode) : undefined), reason: `Did not start: ${run.error ?? 'unknown error'}` });
      continue;
    }

    // The workflow runner's hold: the owner's look, a failed step before it, a usage limit.
    if (run.hold) {
      views.push({ ...base, node: pendingNode, status: run.hold.status, reason: run.hold.reason });
      continue;
    }

    // A legacy self-link can never settle. Silently dropping it could launch stale work.
    if ((run.mode === 'all' || edges.length === 1) && run.after.includes(planId(run.id))) {
      phases.set(run.id, 'dependency');
      views.push({ ...base, node: pendingNode, status: 'blocked', reason: 'Blocked: this run waits for itself' });
      continue;
    }

    const done = edges.filter((e) => e.state === 'done');
    const cut = edges.filter((e) => e.state === 'interrupted');
    const open = edges.filter((e) => e.state !== 'done');
    const satisfied = run.mode === 'any' ? edges.length === 0 || done.length > 0 : open.length === 0;
    const blocked = run.mode === 'any' ? edges.length > 0 && cut.length === edges.length : cut.length > 0;
    if (!satisfied) {
      phases.set(run.id, 'dependency');
      const reason = blocked
        ? `Blocked: ${name(cut[0]!.from)} was interrupted`
        : `Waiting for ${namesLine((run.mode === 'any' ? edges : open).map((e) => name(e.from)), run.mode)}`;
      views.push({ ...base, node: pendingNode, status: blocked ? 'blocked' : 'waiting', reason });
      continue;
    }

    // Its upstreams are done: is its session free, and is there room in the project?
    let held: string | null = null;
    let cause: 'capacity' | 'approval' | 'other' = 'other';
    if (run.target.kind === 'session') {
      const s = byId.get(run.target.id);
      const label = nameOf(s, 'This session');
      if ((placeOf.get(run.id) ?? 0) > 1) held = 'Waiting for an earlier message';
      else if (!s) held = 'Its session is not on the canvas';
      else if (s.owner === 'elsewhere') held = `${label} is open in another app`;
      else if (s.state === 'working') held = `Waiting for ${label} to finish its turn`;
      // A permission, question or terminal prompt waits on the owner; an interrupted session takes
      // its queued prompt (resuming cut-off sessions is what a queued "Continue" is for).
      else if (holdsTurn(s)) {
        held = `${label} needs you first`;
        if (s.need === 'permission') cause = 'approval';
      }
      else if (claimed.has(s.id)) held = `Waiting for ${label} to finish its turn`;
      if (held !== null && run.message) held = s && s.state === 'working' ? 'Queued for after its current turn' : `Queued: ${held}`;
    }
    const key = capacityOf(run);
    const max = maxRunning[key];
    const busy = running.get(key)?.size ?? 0;
    // A message continues a chat already counted; the project's cap is for new work.
    if (held === null && !run.message && max !== undefined && busy >= max) {
      held = `Queued: ${busy} of ${max} running in ${folder || 'No folder'}`;
      cause = 'capacity';
    }
    if (held !== null) {
      phases.set(run.id, cause);
      views.push({ ...base, node: pendingNode, status: 'queued', reason: held });
      continue;
    }
    ready.push(run.id);
    if (run.target.kind === 'session') claimed.add(run.target.id);
    count(key, run.target.kind === 'session' ? run.target.id : `run:${run.id}`);
    views.push({ ...base, node: pendingNode, status: 'starting', reason: 'Starting…' });
  }
  return { views, ready, retire, phases };
}

/** The prompt a run sends: its own, then each finished upstream's last answer when it hands them on. */
export function promptFor(run: QueuedRun, sessions: readonly SessionView[], edges?: RunView['edges']): string {
  if (!run.handOff) return run.prompt;
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const parts = [run.prompt];
  for (const id of run.after) {
    if (edges && !edges.some(e => e.from === id && e.state === 'done')) continue;
    const s = byId.get(id);
    if (!s?.lastAnswer?.trim() || !finished(s)) continue;
    parts.push(`Upstream result from ${s.name.trim() ? `"${s.name.trim()}"` : id}:\n${s.lastAnswer.trim()}`);
  }
  return parts.join('\n\n');
}
