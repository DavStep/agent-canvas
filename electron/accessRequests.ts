// Only main owns the reviewed targets. The project tool can prepare a review but has no
// decision endpoint. Provider transcripts and approval answers are never read as consent.
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { MAX_ACCESS_CHATS, type AccessRequest, type AccessRow } from '../shared/accessRequest.ts';
import { historicalOrchestrator, type ProjectConversation } from '../shared/projectConversations.ts';
import { isPlanId } from '../shared/runs.ts';
import { levelOf, permissionSelection } from '../shared/safety.ts';
import type { SessionView } from '../shared/types.ts';
import type { AcpEngine } from '../server/engines/acp/engine.ts';
import type { SavedSafety, SafetyReview } from '../server/safety/desk.ts';
import type { ChatHub } from './chats.ts';
import type { sessionCommands } from './sessionCommands.ts';

interface Deps {
  sessions(): SessionView[];
  role(id: string): ProjectConversation | undefined;
  coordinator(id: string): boolean;
  folders(folder: string): Promise<string[]>;
  saved(id: string): SavedSafety;
  acp: Pick<AcpEngine, 'fullAccessProfile'>;
  chats: Pick<ChatHub, 'route' | 'state'>;
  commands: Pick<ReturnType<typeof sessionCommands>, 'setSafety'>;
  publish(view: AccessRequest): void;
}

interface Target {
  row: AccessRow;
  identity: string;
  liveMode?: string;
  root: string;
}
interface Batch {
  view: AccessRequest;
  targets: Target[];
  project: string;
  expires: number;
  timer?: NodeJS.Timeout;
}
class Stale extends Error {}
const denied = 'Choose existing worker chats from project_chats in this project.';
const stale = 'Chat or permissions changed. Request a fresh review.';

export class AccessRequests {
  private readonly batches = new Map<string, Batch>();
  constructor(private readonly deps: Deps) {}

  current(origin: string) {
    const batch = this.batches.get(origin);
    return batch ? structuredClone(batch.view) : null;
  }

  private project(origin: string, folder: string) {
    const role = this.deps.role(origin);
    if (!role || role.folder !== folder || historicalOrchestrator(role)) throw new Stale('The project orchestrator changed.');
    return JSON.stringify([role.folder, role.connection, role.agent, role.profile]);
  }

  private inspect(id: string, root: string, applying = false): Target {
    const card = this.deps.sessions().find(s => s.id === id);
    if (!card || isPlanId(id) || this.deps.coordinator(id)) throw new Stale(denied);
    const { provider, cwd, name, startedAt } = card;
    const { engine, engineId } = this.deps.chats.route(id);
    const live = this.deps.chats.state(id) ?? engine.permissionState?.(engineId);
    if (engine.provider !== provider || (live && (live.provider !== provider || live.cwd !== cwd))) throw new Stale(stale);
    const saved = this.deps.saved(id);
    const profile = provider === 'acp' ? this.deps.acp.fullAccessProfile(engineId) : undefined;
    const level = live?.safety ?? levelOf(provider, saved, live?.ownMode);
    // A cold native engine opens with its default until the composer's restore step.
    // The saved restriction is still the owner's choice for that unopened chat.
    const mode = live?.mode || (provider === 'acp' ? profile?.mode ?? null : saved.mode);
    const label = mode === 'plan' ? 'Plan' : mode === 'read-only' ? 'Read only' : undefined;
    const { display, inherited } = permissionSelection(provider, level, mode, profile?.adapter, label);
    const current = inherited ? `${display} (inherited)` : display;
    const row: AccessRow = {
      id, title: name.trim() || 'Untitled session', cwd, provider,
      profile: card.acp?.name, current: live?.modeNext ? `${current} (next turn)` : current,
      busy: live?.turn === 'running' || card.state === 'working' || card.need === 'permission', status: 'ready',
    };
    const problem = card.owner === 'elsewhere' || live?.owner === 'elsewhere' ? 'Open in another app.'
      : (live && !live.safety) || (applying && !live) ? 'Permissions unavailable.'
      : provider === 'acp' && (!profile || profile.agent.id !== card.acp?.id) ? 'No supported Full access profile.'
      : profile?.problem ?? (applying && profile && !profile.connected ? 'Profile unavailable.' : undefined);
    if (problem) {
      row.status = 'unsupported';
      row.detail = problem;
    } else if (level === 'turbo') {
      row.status = 'unchanged';
      row.detail = 'Already selected.';
    } else if (profile && !profile.connected) row.detail = 'Preset checked on connection.';
    // Keep only a digest of the ACP launch configuration. Never send it to the renderer or tool.
    const identity = createHash('sha256').update(JSON.stringify([id, provider, engineId, startedAt, name, cwd,
      card.acp?.id, profile?.agent, profile?.session, saved.safety, saved.mode, level, live?.modeNext?.allowing,
      row.busy, card.providerTurnId, card.lastPromptAt])).digest('hex');
    return { row, identity, liveMode: live?.mode ?? profile?.mode ?? undefined, root };
  }

  async prepare(origin: string, folder: string, ids: string[]) {
    const selection = [...new Set(ids)];
    if (!selection.length || selection.length > MAX_ACCESS_CHATS || selection.includes(origin)) throw new Error(denied);
    const project = this.project(origin, folder);
    const roots = await this.deps.folders(folder);
    const targets = await Promise.all(selection.map(async id => {
      const cwd = this.deps.sessions().find(s => s.id === id)?.cwd;
      if (!cwd || !path.isAbsolute(cwd)) throw new Error(denied);
      const root = await realpath(cwd).catch(() => null);
      if (!root || !roots.includes(root)) throw new Error(denied);
      const target = this.inspect(id, root);
      if (target.row.cwd !== cwd) throw new Error(denied);
      return target;
    }));
    if (this.project(origin, folder) !== project) throw new Error(stale);
    const previous = this.batches.get(origin);
    if (previous?.view.status === 'pending' || previous?.view.status === 'applying') throw new Error('A review is already open in this conversation.');
    // Bound retained summaries and never evict a review under the owner's pointer.
    this.batches.delete(origin);
    if (this.batches.size >= 64) {
      const old = [...this.batches].find(([, b]) => !['pending', 'applying'].includes(b.view.status));
      if (!old) throw new Error('Too many pending reviews.');
      this.batches.delete(old[0]);
    }
    const rows = targets.map(t => t.row);
    const count = rows.filter(r => r.status === 'ready').length;
    const view: AccessRequest = { origin, folder, id: randomUUID(), rows, status: count ? 'pending' : 'complete' };
    const lifetime = 10 * 60_000;
    const batch: Batch = { view, targets, project, expires: Date.now() + lifetime };
    this.batches.set(origin, batch);
    if (count) batch.timer = setTimeout(() => this.expire(batch), lifetime).unref();
    this.deps.publish(structuredClone(view));
    return count ? `Full access review posted here for ${count} of ${rows.length} chats. Waiting for the owner. No permissions changed.`
      : 'No changes available. The review lists the reasons for each chat.';
  }

  private expire(batch: Batch) {
    if (batch.view.status !== 'pending') return;
    batch.view.status = 'expired';
    this.deps.publish(structuredClone(batch.view));
  }

  private async recheck(batch: Batch, target: Target, applying: boolean) {
    const { folder, origin } = batch.view;
    const { id, cwd } = target.row;
    const [roots, root] = await Promise.all([this.deps.folders(folder), realpath(cwd)]).catch(() => { throw new Stale('Project unavailable.'); });
    if (this.project(origin, folder) !== batch.project || root !== target.root || !roots.includes(root)) throw new Stale('Project scope changed.');
    if (Date.now() >= batch.expires) throw new Stale('Review expired.');
    const now = this.inspect(id, root, applying);
    if (now.row.status === 'unsupported') throw new Stale(now.row.detail ?? stale);
    if (now.identity !== target.identity || now.row.status !== 'ready' || (target.liveMode !== undefined && target.liveMode !== now.liveMode)) throw new Stale(stale);
  }

  async decide(origin: string, request: string, decision: unknown) {
    const batch = this.batches.get(origin);
    if (!batch || batch.view.id !== request || batch.view.status !== 'pending' ||
      (decision !== 'approve' && decision !== 'cancel')) throw new Error('No matching pending review.');
    clearTimeout(batch.timer);
    if (Date.now() >= batch.expires) return this.expire(batch);
    const { view } = batch;
    // Consume before the first await. No input from the page selects a target or a level.
    view.status = decision === 'approve' ? 'applying' : 'cancelled';
    this.deps.publish(structuredClone(view));
    if (decision === 'cancel') return;
    for (const target of batch.targets) {
      const { row } = target;
      if (row.status !== 'ready') continue;
      try {
        await this.recheck(batch, target, false);
        const review: SafetyReview = { check: () => this.recheck(batch, target, true) };
        const level = await this.deps.commands.setSafety(row.id, 'turbo', 'owner', review);
        if (level !== 'turbo') throw new Error('The provider did not confirm Full access.');
        row.status = 'applied';
        row.detail = review.next ? 'Next turn. New requests are approved now.' : 'Applied';
      } catch (err) {
        row.status = err instanceof Stale ? 'stale' : 'failed';
        row.detail = err instanceof Error ? err.message.slice(0, 240) : 'Could not confirm the change.';
      }
      this.deps.publish(structuredClone(view));
    }
    view.status = 'complete';
    this.deps.publish(structuredClone(view));
  }
}
