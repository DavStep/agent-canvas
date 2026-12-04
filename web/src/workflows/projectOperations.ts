import { isMainActionTitle, mainActionLabels } from '../../../shared/mainActions.ts';
import { operationTitle } from '../../../shared/operations.ts';
import type { RequestActivity } from '../../../shared/operations.ts';
import type { Snapshot } from '../../../shared/types.ts';
import type { BoardMap, MapStep } from './boardMaps.ts';

const quiet = (step: MapStep) => step.planStatus === 'done' || step.planStatus === 'skipped' || step.state === 'Outcome unknown';
export const currentSteps = (map: BoardMap) => {
  const steps = [...(map.rootActivity ? [map.rootActivity] : []), ...map.steps];
  const retried = new Set(steps.flatMap(s => s.retryOf ?? []));
  const current = steps.filter(s => !retried.has(s.assignmentId ?? s.id) && ['active','needs_you','blocked','failed'].includes(s.planStatus));
  return current.length ? current : steps.filter(s => !quiet(s) && !retried.has(s.assignmentId ?? s.id)).slice(0, 1);
};

// Pre-correlation queue records can still have explicit dependencies. Preserve connected
// components; sharing a sender, a destination chat or a display name is never membership.
function legacyGroups(map: BoardMap): BoardMap[] {
  const byId = new Map(map.steps.map(s => [s.id, s]));
  const adjacent = new Map(map.steps.map(s => [s.id, new Set(s.after)]));
  for (const s of map.steps) for (const id of s.after) adjacent.get(id)?.add(s.id);
  const groups: BoardMap[] = [];
  for (const first of map.steps) {
    if (!byId.has(first.id)) continue;
    const todo = [first.id], steps: MapStep[] = [];
    while (todo.length) {
      const id = todo.pop()!, step = byId.get(id);
      if (!step) continue;
      byId.delete(id); steps.push(step);
      todo.push(...adjacent.get(id) ?? []);
    }
    const root = steps.filter(s => !s.after.length).sort((a,b) => (a.assignedAt ?? 0) - (b.assignedAt ?? 0) || a.id.localeCompare(b.id))[0] ?? first;
    groups.push({ ...map, id: 'assignment:' + root.id, kind: 'Operation', title: root.title, steps });
  }
  return groups;
}

export function projectOperations(formal: BoardMap[], assignments: BoardMap[], snapshot: Snapshot, zoneOf: (id: string) => string | undefined) {
  const result: BoardMap[] = [];
  const groups = new Map<string, BoardMap>();
  for (const map of [...formal, ...assignments]) {
    if (!map.operation) {
      if (map.kind === 'Worker assignments') result.push(...legacyGroups(map));
      else result.push(map);
      continue;
    }
    const group = groups.get(map.operation.id);
    if (!group) {
      const first = { ...map, id: 'request:' + map.operation.id };
      groups.set(map.operation.id, first); result.push(first); continue;
    }
    const assigned = new Map(group.steps.filter(s => s.assignmentId).map(s => [s.assignmentId!, s.id]));
    const ids = new Map(map.steps.map(s => [s.id, s.assignmentId && assigned.get(s.assignmentId) || map.id + '/' + s.id]));
    group.steps.push(...map.steps.filter(s => !s.assignmentId || !assigned.has(s.assignmentId)).map(s => ({
      ...s, id: ids.get(s.id)!, after: s.after.map(id => ids.get(id) ?? assigned.get(id) ?? id),
      handoff: s.handoff?.from ? { from: ids.get(s.handoff.from) ?? assigned.get(s.handoff.from) ?? s.handoff.from } : s.handoff,
    })));
    group.originLabel ??= map.originLabel;
    group.done = undefined;
  }

  const sessions = new Map(snapshot.sessions.map(s => [s.id, s]));
  for (const group of groups.values()) {
    const aliases = new Map<string, string[]>();
    for (const step of group.steps) {
      for (const key of new Set([step.chat, step.assignmentId && 'plan:' + step.assignmentId])) {
        if (key) aliases.set(key, [...aliases.get(key) ?? [], step.id]);
      }
    }
    for (const step of group.steps) {
      if (!step.requiredChats?.length) continue;
      step.after = []; step.external = [];
      for (const upstream of step.requiredChats) {
        const matches = aliases.get(upstream);
        if (matches?.length === 1 && matches[0] !== step.id) step.after.push(matches[0]!);
        else step.external.push(sessions.get(upstream)?.name || 'Upstream chat');
      }
    }
  }
  const requests = [...snapshot.operationRequests ?? []];
  const latest = new Map<string, RequestActivity>();
  for (const r of requests) if (r.at >= (latest.get(r.chat)?.at ?? -1)) latest.set(r.chat, r);
  // Providers also discover turns started outside this build. Only project the visible
  // current turn; a reused worker's chat name cannot identify a historical assignment.
  const represented = new Set(result.flatMap(m => m.steps.flatMap(s => s.chat && !quiet(s) ? [s.chat] : [])));
  for (const s of sessions.values()) {
    const last = latest.get(s.id);
    if ((last && (last.at >= (s.lastPromptAt ?? 0) || last.state === 'active')) || represented.has(s.id) || !s.lastPrompt || !(s.providerTurnId || s.lastPromptAt)
      || (s.state !== 'working' && !(s.state === 'needs_you' && s.need !== 'reply'))) continue;
    requests.push({ id: JSON.stringify([s.id, s.providerTurnId ?? s.lastPromptAt]), title: operationTitle(s.lastPrompt), chat: s.id,
      activity: s.activity || s.recentSteps?.findLast(step => step.status === 'running')?.label,
      at: s.lastPromptAt ?? s.stateSince, state: s.state === 'working' ? 'active' : 'needs_you', word: s.state === 'working' ? 'Working' : 'Needs you' });
  }

  const actionTitles = new Map<string, string>();
  for (const r of requests) {
    const zone = zoneOf(r.chat);
    if (!zone) continue;
    if (r.mainAction && Object.hasOwn(mainActionLabels, r.mainAction)) actionTitles.set(r.id, mainActionLabels[r.mainAction]);
    const group = groups.get(r.id);
    const s = sessions.get(r.chat);
    const resumed = r.word === 'Last seen working' && s?.lastPromptAt === r.at;
    const live = latest.get(r.chat) === r && s && (r.state === 'active' || resumed);
    const settled = resumed && s.state === 'idle' && !!s.lastAnswer;
    const working = resumed && s.state === 'working';
    const activity = r.activity || (live ? s.activity || s.recentSteps?.findLast(step => step.status === 'running')?.label : undefined);
    const root: MapStep = { id: 'request:' + r.id, title: r.title, state: settled ? 'Done' : working ? 'Working' : r.word, planStatus: settled ? 'done' : working ? 'active' : r.state, activity, chat: r.chat, after: [], assignedAt: r.at };
    if (group) { group.rootActivity = root; continue; }
    result.push({ id: root.id, zone, kind: 'Operation', operation: r, title: r.title, steps: [root] });
  }
  const visible: BoardMap[] = [], histories = new Map<string, BoardMap[]>();
  for (const map of result) {
    let primary = true;
    if (map.kind === 'Operation' && map.operation?.boardAction) map.title = map.operation.boardAction;
    else if (map.kind === 'Operation' && !isMainActionTitle(map.title)) {
      const action = (map.operation && actionTitles.get(map.operation.id)) || map.steps.find(s => isMainActionTitle(s.title))?.title;
      if (action) map.title = action;
      else {
        // Ordinary turns already have a chat card. Keep recorded assignments
        // available for inspection and retry behind one compact zone control.
        if (!map.steps.some(s => s.assignmentId)) continue;
        primary = false;
      }
    }
    if (primary && currentSteps(map).length) { visible.push(map); continue; }
    const list = histories.get(map.zone) ?? []; list.push(map); histories.set(map.zone, list);
  }
  const started = (m: BoardMap) => m.rootActivity?.assignedAt ?? m.createdAt ?? Math.min(...m.steps.map(s => s.assignedAt ?? Infinity));
  visible.sort((a, b) => started(a) - started(b));
  for (const [zone, history] of histories) {
    history.sort((a,b) => (b.steps[0]?.assignedAt ?? 0) - (a.steps[0]?.assignedAt ?? 0));
    visible.push({ id: 'history:' + zone, zone, title: history.some(m => currentSteps(m).length) ? 'Assignments and history' : 'Operation history', kind: 'History', steps: [], history });
  }
  return visible;
}
