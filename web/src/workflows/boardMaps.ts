import { planView, type StepStatus } from '../../../shared/plans.ts';
import type { Layout, Snapshot, WorkerAssignment } from '../../../shared/types.ts';
import { STEP_STATE_LABEL, type WorkflowRunView } from '../../../shared/workflows.ts';

export interface MapStep {
  id: string;
  title: string;
  state: string;
  planStatus?: StepStatus;
  assignedAt?: number;
  detail?: string;
  chat?: string;
  after: string[];
  external?: string[];
  mode?: 'all' | 'any';
}
export interface BoardMap {
  id: string;
  zone: string;
  task?: string;
  done?: number;
  kind: 'Workflow' | 'Linked plan' | 'Worker assignments';
  title: string;
  detail?: string;
  steps: MapStep[];
}

const outcomeWord: Record<WorkerAssignment['outcome'], string> = {
  pending: 'Awaiting result', finished: 'Done', blocked: 'Blocked', stopped: 'Stopped',
  interrupted: 'Interrupted', permission: 'Needs you', unknown: 'Outcome unknown',
};

export function boardMaps(snapshot: Snapshot | null, layout: Layout | null, flows: readonly WorkflowRunView[]): BoardMap[] {
  if (!snapshot || !layout) return [];
  const sessions = new Map(snapshot.sessions.map(s => [s.id, s]));
  const projects = new Map(Object.entries(snapshot.projectChats ?? {}).map(([folder, owner]) => [owner, folder]));
  const runs = snapshot.runs ?? [];
  const queues = new Map(runs.map(r => [r.id, r]));
  const zoneOfFolder = (folder: string) => layout.zones.find(z => z.path === folder)?.id ?? 'folder:' + (folder.split('/').filter(Boolean).at(-1) ?? '');
  const zoneOfChat = (id: string) => {
    const s = sessions.get(id);
    const folder = projects.get(id);
    const assigned = layout.assignments[id];
    if (assigned && layout.zones.some(z => z.id === assigned)) return assigned;
    if (folder) return zoneOfFolder(folder);
    if (s) return 'folder:' + s.folder;
    const queued = id.startsWith('plan:') && queues.get(id.slice(5));
    return queued ? 'folder:' + queued.folder : undefined;
  };
  const result: BoardMap[] = [];
  const claims = new Map<string, Set<string>>();
  function claim(chat: string, map: string) {
    const ids = claims.get(chat) ?? new Set();
    ids.add(map);
    claims.set(chat, ids);
  }
  for (const flow of flows) {
    const id = 'workflow:' + flow.id;
    const steps = flow.steps.map(s => {
      if (s.node) claim(s.node, id);
      if (s.sessionId) claim(s.sessionId, id);
      return { id: s.id, title: s.title, detail: s.reason, state: s.state === 'review' ? 'Review needed' : STEP_STATE_LABEL[s.state],
        chat: s.sessionId ?? s.node ?? undefined, after: s.after };
    });
    result.push({ id, kind: 'Workflow', title: flow.name, task: flow.task, detail: flow.reason, zone: zoneOfFolder(flow.folder), steps });
  }
  for (const run of runs) if (run.workflow) claim('plan:' + run.id, 'workflow:' + run.workflow.run);

  const linked = new Set<string>();
  const linkedReceipts = new Set<string>();
  const receipts = snapshot.workerAssignments ?? [];
  for (const plan of snapshot.plans ?? []) {
    if (!plan.steps.length) continue;
    const view = planView(plan, snapshot);
    const aliases = new Map<string, string[]>();
    for (const s of plan.steps) {
      for (const key of new Set([s.chat, s.queue && 'plan:' + s.queue.id])) {
        if (key) aliases.set(key, [...aliases.get(key) ?? [], s.id]);
      }
    }
    const steps = view.steps.map((s, i): MapStep => {
      const raw = plan.steps[i]!;
      const runId = raw.chat?.startsWith('plan:') ? raw.chat.slice(5) : raw.queue?.id;
      const run = runId ? queues.get(runId) : undefined;
      const after: string[] = [], external: string[] = [];
      for (const from of run?.edges.map(e => e.from) ?? raw.queue?.after ?? []) {
        const ids = aliases.get(from);
        if (ids?.length === 1) after.push(ids[0]!);
        else external.push(sessions.get(from)?.name || 'Upstream chat');
      }
      const chat = s.chat ?? run?.node ?? (raw.chat?.startsWith('plan:') ? undefined : raw.chat);
      if (chat) {
        linked.add(plan.owner + '\n' + chat);
        // A worker can be reused. Prefer its exact queue receipt, then a single handoff
        // made when the agent linked the step. Never hide every previous turn in that chat.
        if (runId) linkedReceipts.add(runId);
        else {
          const at = raw.linkedAt ?? plan.createdAt;
          const matches = receipts.filter(a => a.origin === plan.owner && a.worker === chat && Math.abs(a.at - at) < 5000);
          if (matches.length === 1) linkedReceipts.add(matches[0]!.id);
        }
      }
      return { id: s.id, title: s.title, state: s.word, planStatus: s.status, detail: s.detail, chat, after, external, mode: run?.mode ?? raw.queue?.mode };
    });
    // Hide a plan mirror only when every step points to the very same recorded workflow.
    const mirror = result.some(flow => flow.kind === 'Workflow' && plan.steps.every(s => s.chat && claims.get(s.chat)?.has(flow.id)));
    if (mirror) continue;
    const memberZones = [...new Set(steps.flatMap(s => s.chat ? zoneOfChat(s.chat) ?? [] : []))];
    const zone = zoneOfChat(plan.owner) ?? (memberZones.length === 1 ? memberZones[0] : undefined);
    if (zone) result.push({ id: 'plan:' + plan.owner + ':' + plan.createdAt, kind: 'Linked plan', zone, title: plan.title, done: view.done, steps });
  }

  // A queued handoff and the marked worker submission share the run id, including on relaunch.
  const sent = new Map(receipts.map(a => [a.id, a]));
  const assignments = new Map<string, BoardMap>();
  const upstream = new Map<string, readonly string[]>();
  function add(origin: string, zone: string, step: MapStep, after: readonly string[]) {
    const id = 'assignments:' + origin;
    const map: BoardMap = assignments.get(id) ?? { id, kind: 'Worker assignments', zone, title: 'Worker handoffs', steps: [] };
    map.steps.push(step);
    assignments.set(id, map);
    upstream.set(step.id, after);
  }
  for (const run of runs) {
    if (run.by !== 'orchestrator' || !run.returnTo || run.workflow || sent.has(run.id) || run.status === 'started') continue;
    if (linkedReceipts.has(run.id) || (run.node && linked.has(run.returnTo + '\n' + run.node))) continue;
    const title = run.target.kind === 'new' ? run.target.title : run.node && sessions.get(run.node)?.name;
    add(run.returnTo, zoneOfChat(run.returnTo) ?? 'folder:' + run.folder, { id: run.id, title: title || 'Worker chat',
      assignedAt: run.createdAt, state: run.status[0]!.toUpperCase() + run.status.slice(1), detail: run.reason, chat: run.node ?? undefined,
      after: [], mode: run.mode }, run.edges.map(e => e.from));
  }
  for (const a of [...sent.values()].reverse()) {
    if (linkedReceipts.has(a.id) || claims.has('plan:' + a.id)) continue;
    const zone = zoneOfChat(a.origin) ?? zoneOfChat(a.worker);
    if (!zone) continue;
    const session = sessions.get(a.worker);
    let state = outcomeWord[a.outcome];
    if (a.outcome === 'pending' && a.working) {
      state = session?.state === 'needs_you' && (session.need === 'question' || session.need === 'permission') ? 'Needs you' : 'Working';
    }
    add(a.origin, zone, { id: a.id, title: a.title || session?.name || 'Worker chat', state, assignedAt: a.at, chat: a.worker, after: [], mode: a.queue?.mode,
      detail: a.outcome === 'permission' ? 'Open the worker chat to review its permission request.' : undefined }, a.queue?.after ?? []);
  }
  for (const map of assignments.values()) {
    for (const step of map.steps) {
      for (const from of upstream.get(step.id) ?? []) {
        const matches = map.steps.filter(s => 'plan:' + s.id === from || s.chat === from);
        if (matches.length === 1 && matches[0] !== step) step.after.push(matches[0]!.id);
        else (step.external ??= []).push(sessions.get(from)?.name || 'Upstream chat');
      }
    }
  }
  return [...result, ...assignments.values()];
}
