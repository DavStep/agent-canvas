import { operationTitle, type OperationRef } from '../../../shared/operations.ts';
import { projectOperations } from './projectOperations.ts';
import { boardChatKind, workflowChatKind, type ChatKind } from '../../../shared/chatKind.ts';
import { planView, type StepView, type StepStatus } from '../../../shared/plans.ts';
import type { Layout, Snapshot, WorkerAssignment } from '../../../shared/types.ts';
import { STEP_STATE_LABEL, type StepState, type WorkflowRunView } from '../../../shared/workflows.ts';

export interface MapStep {
  id: string;
  title: string;
  state: string;
  planStatus: StepStatus;
  chatKind?: StepView['chatKind'];
  /** The assigning chat is distinct from a prerequisite. A null source denotes the map's origin. */
  handoff?: { from: string | null };
  activity?: string;
  assignmentId?: string;
  workflowStep?: { run: string; step: string };
  retryOf?: string;
  retryAttempt?: number;
  assignedAt?: number;
  detail?: string;
  chat?: string;
  after: string[];
  requiredChats?: readonly string[];
  external?: string[];
  mode?: 'all' | 'any';
}
export interface BoardMap {
  id: string;
  zone: string;
  originLabel?: string;
  task?: string;
  done?: number;
  operation?: OperationRef;
  history?: BoardMap[];
  rootActivity?: MapStep;
  createdAt?: number;
  kind: 'Operation' | 'History' | 'Workflow' | 'Linked plan' | 'Worker assignments';
  title: string;
  detail?: string;
  steps: MapStep[];
}

const outcomeWord: Record<WorkerAssignment['outcome'], string> = {
  pending: 'Awaiting result', finished: 'Done', blocked: 'Blocked', stopped: 'Stopped',
  interrupted: 'Interrupted', permission: 'Needs you', unknown: 'Outcome unknown',
};

const flowStatus: Record<StepState, StepStatus> = {
  waiting: 'pending', queued: 'pending', starting: 'active', working: 'active', needs_you: 'needs_you',
  review: 'needs_you', done: 'done', failed: 'failed', interrupted: 'failed', blocked: 'blocked', skipped: 'skipped', stopped: 'skipped',
};
const assignmentStatus: Record<WorkerAssignment['outcome'], StepStatus> = {
  pending: 'pending', finished: 'done', blocked: 'blocked', stopped: 'skipped', interrupted: 'failed', permission: 'needs_you', unknown: 'pending',
};

export function boardMaps(snapshot: Snapshot | null, layout: Layout | null, flows: readonly WorkflowRunView[], kinds?: Readonly<Record<string, ChatKind>>, placement: 'widget' | 'automatic' = 'widget'): BoardMap[] {
  if (!snapshot || !layout) return [];
  if (placement === 'automatic' && !flows.length && !snapshot.scriptWorkflows?.length) return [];
  const sessions = new Map(snapshot.sessions.map(s => [s.id, s]));
  const projects = new Map(Object.entries(snapshot.projectChats ?? {}).map(([folder, owner]) => [owner, folder]));
  for (const c of snapshot.projectConversations ?? []) projects.set(c.id, c.folder);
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
  function kindOf(chat: string | null | undefined, title: string, queuedKind?: ChatKind, fallbackKind?: ChatKind) {
    const session = chat ? sessions.get(chat) : undefined;
    return boardChatKind(session ?? { name: title, lastPrompt: null, chatKind: fallbackKind }, chat ? kinds?.[chat] : undefined, queuedKind);
  }
  const result: BoardMap[] = [];
  const claims = new Map<string, Set<string>>();
  function claim(chat: string, map: string) {
    const ids = claims.get(chat) ?? new Set();
    ids.add(map);
    claims.set(chat, ids);
  }
  const queueByNode = new Map(runs.filter(r => r.node).map(r => [r.node, r]));
  for (const flow of flows) {
    if (placement === 'automatic' && flow.steps.length < 2) continue;
    const id = 'workflow:' + flow.id;
    const steps = flow.steps.map(s => {
      if (s.queueId) claim('plan:' + s.queueId, id);
      if (s.node) claim(s.node, id);
      if (s.sessionId) claim(s.sessionId, id);
      const chat = s.sessionId ?? s.node;
      const target = queueByNode.get(s.node)?.target;
      const chatKind = kindOf(chat, s.title, target && target.kind !== 'handoff' ? target.chatKind : undefined, workflowChatKind(s.id));
      return { id: s.id, assignmentId: s.queueId, workflowStep: { run: flow.id, step: s.id }, title: s.title, chatKind, detail: s.reason, activity: s.state === 'working' && chat ? sessions.get(chat)?.activity ?? undefined : undefined, planStatus: flowStatus[s.state], state: s.state === 'review' ? 'Review needed' : STEP_STATE_LABEL[s.state],
        chat: s.sessionId ?? s.node ?? undefined, after: s.after };
    });
    result.push({ id, operation: flow.operation, createdAt: flow.createdAt, kind: 'Workflow', title: flow.name, task: flow.task, detail: flow.reason, zone: zoneOfFolder(flow.folder), steps });
  }
  // Only executions of a predefined multi-step pipeline get automatic board space.
  // Each run owns its card, even when two workflows share the same originating request.
  if (placement === 'automatic') {
    const finished = new Set(flows.filter(f => f.status === 'done' || f.status === 'stopped').map(f => 'workflow:' + f.id));
    for (const run of snapshot.scriptWorkflows ?? []) {
      // A template may itself delegate the release command to one of its step chats.
      if (run.assignmentId && flows.some(flow => flow.steps.length >= 2 && flow.steps.some(step => step.queueId === run.assignmentId))) continue;
      const id = 'script:' + run.id;
      const steps = run.steps.map((s, i): MapStep => ({ id: String(i), title: s.title, chat: run.chat, chatKind: 'infra',
        after: i ? [String(i - 1)] : [], planStatus: flowStatus[s.state], state: STEP_STATE_LABEL[s.state] }));
      const settled = run.status === 'done';
      if (settled) finished.add(id);
      const status = run.status === 'running' ? 'working' : run.status;
      const rootActivity: MapStep | undefined = steps.some(s => s.planStatus === flowStatus[status]) ? undefined
        : { id: 'run', title: 'Idle Wizard release', chat: run.chat, after: [], planStatus: flowStatus[status], state: STEP_STATE_LABEL[status] };
      result.push({ id, zone: zoneOfChat(run.chat) ?? zoneOfFolder(run.folder), kind: 'Workflow', createdAt: run.at,
        title: 'Idle Wizard release', steps, rootActivity });
    }
    const active = result.filter(m => !finished.has(m.id));
    const history = new Map<string, BoardMap[]>();
    for (const m of result) if (finished.has(m.id)) {
      const rows = history.get(m.zone) ?? []; rows.push(m); history.set(m.zone, rows);
    }
    for (const [zone, rows] of history) active.push({ id: 'workflow-history:' + zone, zone, kind: 'History', title: 'Workflow history',
      steps: [], history: rows.sort((a,b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)) });
    return active;
  }
  for (const run of runs) if (run.workflow) claim('plan:' + run.id, 'workflow:' + run.workflow.run);

  const linked = new Set<string>();
  const linkedReceipts = new Set<string>();
  const receipts = snapshot.workerAssignments ?? [];
  for (const plan of snapshot.plans ?? []) {
    if (!plan.steps.length) continue;
    const view = planView(plan, snapshot);
    const aliases = new Map<string, string[]>();
    const recorded = new Map<string, WorkerAssignment>();
    for (const s of plan.steps) {
      const at = s.linkedAt ?? plan.createdAt;
      const matches = receipts.filter(a => a.worker === s.chat && (a.origin === plan.owner || plan.steps.some(p => p.chat === a.origin)) &&
        ((s.assignmentId || s.queue) ? a.id === (s.assignmentId ?? s.queue?.id) : plan.operation ? a.operation?.id === plan.operation.id : Math.abs(a.at - at) < 5000));
      const receipt = matches.length === 1 ? matches[0] : undefined;
      if (receipt) recorded.set(s.id, receipt);
      const queueId = s.queue?.id ?? s.assignmentId ?? receipt?.id;
      for (const key of new Set([s.chat, queueId && 'plan:' + queueId])) {
        if (key) aliases.set(key, [...aliases.get(key) ?? [], s.id]);
      }
    }
    const steps = view.steps.map((s, i): MapStep => {
      const raw = plan.steps[i]!;
      const receipt = recorded.get(s.id);
      const runId = raw.chat?.startsWith('plan:') ? raw.chat.slice(5) : raw.queue?.id ?? raw.assignmentId ?? receipt?.id;
      const run = runId ? queues.get(runId) : undefined;
      const required = run?.edges.map(e => e.from) ?? raw.queue?.after ?? receipt?.queue?.after;
      const after: string[] = [], external: string[] = [];
      for (const from of required ?? []) {
        const ids = aliases.get(from);
        if (ids?.length === 1 && ids[0] !== s.id) after.push(ids[0]!);
        else external.push(sessions.get(from)?.name || 'Upstream chat');
      }
      const chat = s.chat ?? run?.node ?? (raw.chat?.startsWith('plan:') ? undefined : raw.chat);
      if (chat) linked.add(plan.owner + '\n' + chat);
      if (runId) linkedReceipts.add(runId);
      const sender = run?.returnTo ?? receipt?.origin;
      const source = sender && aliases.get(sender);
      const direct = sender && !required?.length && (required !== undefined || (receipt && !receipt.id.startsWith('run-')));
      const handoff = direct && sender === plan.owner ? { from: null }
        : direct && source?.length === 1 && source[0] !== s.id ? { from: source[0]! } : undefined;
      return { id: s.id, requiredChats: required, assignmentId: runId, retryAttempt: run?.failure?.canRetry ? run.failure.attempt : undefined, title: s.title, state: s.word, planStatus: s.status, chatKind: kindOf(chat, s.title, run && run.target.kind !== 'handoff' ? run.target.chatKind : undefined, s.chatKind), detail: s.detail, activity: s.status === 'active' && chat ? receipt?.activity || sessions.get(chat)?.activity || undefined : undefined, chat, after, external, handoff,
        mode: run?.mode ?? raw.queue?.mode ?? receipt?.queue?.mode };
    });
    // Hide a plan mirror only when every step points to the very same recorded workflow.
    const mirror = result.find(flow => flow.kind === 'Workflow' && plan.steps.every((s, i) => {
      if (s.queue || s.assignmentId || plan.operation || flow.operation) return !!steps[i]?.assignmentId && flow.steps.some(f => f.assignmentId === steps[i]!.assignmentId);
      return s.chat && claims.get(s.chat)?.has(flow.id);
    }));
    if (mirror) {
      // The runner owns holds and actions. For finished work the linked chat may report
      // a more precise outcome, or still owe the stage the owner's plan asked for.
      for (const step of mirror.steps) {
        if (step.planStatus !== 'done' || !step.chat) continue;
        const linkedSteps = steps.filter(s => s.chat === step.chat);
        if (linkedSteps.length !== 1) continue;
        const linkedStep = linkedSteps[0]!;
        step.planStatus = linkedStep.planStatus;
        step.state = linkedStep.state;
        step.detail = linkedStep.detail ?? step.detail;
      }
      continue;
    }
    const memberZones = [...new Set(steps.flatMap(s => s.chat ? zoneOfChat(s.chat) ?? [] : []))];
    const zone = zoneOfChat(plan.owner) ?? (memberZones.length === 1 ? memberZones[0] : undefined);
    if (zone) result.push({ id: 'plan:' + plan.owner + ':' + plan.createdAt, operation: plan.operation, createdAt: plan.createdAt, kind: 'Linked plan', originLabel: projects.has(plan.owner) ? 'Orchestrator' : sessions.get(plan.owner)?.name || 'Assigning chat', zone, title: plan.title, done: view.done, steps });
  }

  // A queued handoff and the marked worker submission share the run id, including on relaunch.
  const sent = new Map(receipts.map(a => [a.id, a]));
  const assignments = new Map<string, BoardMap>();
  const upstream = new Map<string, readonly string[]>();
  function add(origin: string, zone: string, step: MapStep, after: readonly string[], operation?: OperationRef) {
    const id = operation ? 'request:' + operation.id : 'assignments:' + origin;
    const map: BoardMap = assignments.get(id) ?? { id, operation, kind: operation ? 'Operation' : 'Worker assignments', originLabel: projects.has(origin) ? 'Orchestrator' : sessions.get(origin)?.name || 'Assigning chat', zone, title: operation?.title ?? 'Earlier assignments', steps: [] };
    if (operation?.boardAction && !map.operation?.boardAction) map.operation = operation;
    step.requiredChats = after;
    step.assignmentId = step.id;
    step.retryOf = operation?.retryOf;
    if (step.handoff && operation?.via) step.handoff = { from: operation.via };
    map.steps.push(step);
    assignments.set(id, map);
    upstream.set(step.id, after);
  }
  for (const run of runs) {
    if (run.by !== 'orchestrator' || !run.returnTo || run.workflow || sent.has(run.id) || run.status === 'started') continue;
    if (linkedReceipts.has(run.id) || (!run.operation && run.node && linked.has(run.returnTo + '\n' + run.node))) continue;
    const title = (run.target.kind === 'new' && run.target.title) || (run.prompt && operationTitle(run.prompt)) || (run.node && sessions.get(run.node)?.name);
    add(run.returnTo, zoneOfChat(run.returnTo) ?? 'folder:' + run.folder, { id: run.id, title: title || 'Worker chat',
      chatKind: kindOf(run.node, title || '', run.target.kind !== 'handoff' ? run.target.chatKind : undefined),
      assignedAt: run.createdAt, retryAttempt: run.failure?.canRetry ? run.failure.attempt : undefined, planStatus: run.status === 'blocked' ? 'blocked' : run.status === 'starting' ? 'active' : 'pending',
      handoff: run.edges.length ? undefined : { from: null }, state: run.status[0]!.toUpperCase() + run.status.slice(1), detail: run.reason, chat: run.node ?? undefined,
      after: [], mode: run.mode }, run.edges.map(e => e.from), run.operation);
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
    add(a.origin, zone, { id: a.id, title: a.title || ('Assignment · ' + new Date(a.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })), state, chatKind: kindOf(a.worker, a.title ?? ''),
      activity: a.working ? a.activity || session?.activity || session?.recentSteps?.findLast(s => s.status === 'running')?.label : undefined,
      planStatus: state === 'Working' ? 'active' : state === 'Needs you' ? 'needs_you' : assignmentStatus[a.outcome],
      handoff: (a.queue ? !a.queue.after.length : !a.id.startsWith('run-')) ? { from: null } : undefined, assignedAt: a.at, chat: a.worker, after: [], mode: a.queue?.mode,
      detail: a.reason || (a.outcome === 'permission' ? 'Open the worker chat to review its permission request.' : !a.title ? session?.name : undefined) }, a.queue?.after ?? [], a.operation);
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
  return projectOperations(result, [...assignments.values()], snapshot, zoneOfChat);
}
