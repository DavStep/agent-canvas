import { randomUUID } from 'node:crypto';
import { requestLabel, type AgentRequest } from '../shared/agentRequests.ts';
import type { TaskUpdate } from '../server/engines/engine.ts';
import { handoffOf, isHandoffTool } from '../shared/delegation.ts';
import type { QueuedRun } from '../shared/runs.ts';

type Progress = AgentRequest['status'];
interface Pending {
  request: AgentRequest;
  sessions: Set<string>;
  runs: Set<string>;
  calls: Set<string>;
  stopped: boolean;
}

/** Only the short request label and the work still outstanding survive the send.
    Main owns these so switching panels or reloading the renderer doesn't lose a request. */
export class AgentRequests {
  constructor(private readonly finished?: (request: AgentRequest) => void) {}

  private pending: Pending[] = [];
  private recent: AgentRequest[] = [];

  add(thread: string, text: string, at: number, messageId?: string): void {
    const label = structuredClone(requestLabel(text));
    this.pending.push({ request: { id: randomUUID(), thread, label, at, messageId, status: 'working' },
      sessions: new Set([thread]), runs: new Set(), calls: new Set(), stopped: false });
  }

  /** Engine notifications also arrive when the panel is closed. Ignore ordinary token deltas. */
  update(session: string, u: TaskUpdate): boolean {
    if (!this.pending.length || !(u.op === 'upsert' || u.op === 'queuedTurns' || u.op === 'meta' && u.patch.turn)) return false;
    if (u.op === 'upsert' && !['tool', 'notice', 'approval', 'question'].includes(u.item.kind)) return false;
    const watching = this.pending.filter(p => p.sessions.has(session));
    if (!watching.length) return false;
    if (u.op === 'queuedTurns') {
      const direct = watching.filter(p => p.request.thread === session);
      const finished = u.remaining === 0 ? watching : direct.slice(0, Math.max(0, direct.length - u.remaining));
      for (const p of finished) {
        p.sessions.delete(session);
        if (u.failed) p.stopped = true;
      }
      return true;
    }
    if (u.op === 'meta') return true;
    const item = u.item;
    if (item.kind === 'notice') {
      if (item.text === 'Stopped') for (const p of watching) p.stopped = true;
      return false;
    }
    if (item.kind !== 'tool') return true;
    if (!isHandoffTool(item.name)) return false;
    // A steer can arrive between the start and result of an earlier request's call.
    const key = JSON.stringify([session, item.id]);
    const p = watching.find(task => task.calls.has(key)) ?? watching.at(-1)!;
    if (item.status === 'running' || item.status === 'waiting') {
      p.calls.add(key);
      return false;
    }
    p.calls.delete(key);
    if (item.status !== 'done') return false;
    const target = handoffOf({ ...item, failed: false });
    const output = item.output ?? '';
    const run = /\brun ([\w-]+)[):]|\bas plan:([\w-]+):/.exec(output);
    const runId = run?.[1] ?? run?.[2];
    if (runId) p.runs.add(runId);
    else if (target?.id) p.sessions.add(target.id);
    return true;
  }

  views(progress: (id: string) => Progress, run: (id: string) => QueuedRun | undefined): AgentRequest[] {
    const active: Pending[] = [];
    for (const p of this.pending) {
      let status: Progress = 'done';
      for (const id of p.runs) {
        const r = run(id);
        if (r && r.state !== 'started') {
          if (r.state === 'failed') status = 'interrupted';
          else if (status === 'done') status = 'queued';
          continue;
        }
        p.runs.delete(id);
        if (r?.startedId) p.sessions.add(r.startedId);
        else p.stopped = true; // a queued run was taken back
      }
      for (const id of p.sessions) {
        const live = progress(id);
        if (live === 'interrupted') p.stopped = true;
        if (live === 'done' || live === 'stopped') {
          p.sessions.delete(id);
          if (live === 'stopped') p.stopped = true;
        } else if (live === 'interrupted' || status !== 'interrupted' && (live === 'waiting' || status === 'done')) {
          status = live;
        }
      }
      if (status === 'done' && p.stopped) status = 'stopped';
      p.request = { ...p.request, status };
      if (p.sessions.size || p.runs.size) active.push(p);
      else {
        this.recent.push(p.request);
        this.finished?.(p.request);
      }
    }
    this.pending = active;
    this.recent = this.recent.slice(-40);
    return [...this.recent, ...active.map(p => p.request)];
  }
}
