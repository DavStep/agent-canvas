// ~/.agent-canvas/sessions.json: the sessions started here, and the model and permission mode the
// owner picked for each chat. Written atomically (0600, folder 0700); a damaged file is moved
// aside and the list starts empty. Without a file (demo mode) it lives in memory only.
import { isChatKind, type ChatKind } from '../shared/chatKind.ts';
import { type BackendKey, isAgentConnection, parseBackendKey } from '../shared/agentConnection.ts';
import type { Provider } from '../shared/chat.ts';
import { historicalOrchestrator, primaryOrchestrator, type ProjectConversation as ProjectChat } from '../shared/projectConversations.ts';
import { projectFolders } from './agent/projectFolders.ts';
import { loadJson, saveJsonAtomic } from './persist.ts';
import { isSafetyLevel, type SafetyLevel } from '../shared/safety.ts';

export interface StartedSession { id: string; provider: Provider; cwd: string; startedAt: number }
export interface ChatSettings {
  chatKind?: ChatKind;
  model: string | null; mode: string | null; effort?: string | null;
  /** The safety level picked for the chat (shared/safety.ts); absent: none was, and the mode says. */
  safety?: SafetyLevel;
}
type Switch = import('../shared/projectConversations.ts').OrchestratorSwitch;
/** globeChats: the canvas agent's conversation per backend (shared/agentConnection.ts backendKey).
    switches: the newest orchestrator moves between subscriptions. */
interface SessionsData { globeChats?: Partial<Record<BackendKey, string>>; projects?: ProjectChat[]; switches?: Switch[]; version: 1; started: StartedSession[]; settings: Record<string, ChatSettings> }

/** The newest entries kept of each list. */
const MAX_STARTED = 500;
const MAX_SETTINGS = 1000;
const MAX_SWITCHES = 200;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNullableString = (v: unknown): boolean => v === null || typeof v === 'string';

function isStarted(v: unknown): v is StartedSession {
  return isRecord(v) && typeof v.id === 'string' && (v.provider === 'claude' || v.provider === 'codex')
    && typeof v.cwd === 'string' && typeof v.startedAt === 'number' && Number.isFinite(v.startedAt);
}

function isSwitch(v: unknown): v is Switch {
  return isRecord(v) && typeof v.slot === 'string' && typeof v.from === 'string' && typeof v.to === 'string' && typeof v.at === 'number'
    && typeof v.fromName === 'string' && typeof v.toName === 'string' && (v.carried === 'transcript' || v.carried === 'brief');
}

function isProjectChat(p: unknown): p is ProjectChat {
  return isRecord(p) && typeof p.id === 'string' && typeof p.folder === 'string' && isAgentConnection(p.connection)
    && (p.profile === undefined || typeof p.profile === 'string')
    && (p.agent === undefined || typeof p.agent === 'string')
    && (p.registeredFolder === undefined || typeof p.registeredFolder === 'string')
    && (p.superseded === undefined || p.superseded === true)
    && (p.continuedIn === undefined || typeof p.continuedIn === 'string');
}

function isSessionsData(v: unknown): v is SessionsData {
  return isRecord(v) && v.version === 1 && Array.isArray(v.started) && v.started.every(isStarted) && isRecord(v.settings)
    && (v.globeChats === undefined || (isRecord(v.globeChats) && Object.entries(v.globeChats).every(([k, id]) => parseBackendKey(k) !== null && typeof id === 'string')))
    && (v.projects === undefined || (Array.isArray(v.projects) && v.projects.every(isProjectChat)))
    && (v.switches === undefined || (Array.isArray(v.switches) && v.switches.every(isSwitch)))
    && Object.values(v.settings).every((s) => isRecord(s) && (s.chatKind === undefined || isChatKind(s.chatKind)) && isNullableString(s.model) && isNullableString(s.mode) && (s.effort === undefined || isNullableString(s.effort)) && (s.safety === undefined || isSafetyLevel(s.safety)));
}

export class SessionsFile {
  /** Saves run one after another, each writing the latest data. */
  private chain: Promise<void> = Promise.resolve();
  private readonly projectAliases = new Map<string, string>();

  private constructor(private readonly file: string | null, private data: SessionsData) {}

  static async load(file: string | null): Promise<SessionsFile> {
    const empty: SessionsData = { version: 1, started: [], settings: {} };
    const sessions = new SessionsFile(file, file === null ? empty : await loadJson(file, empty, isSessionsData));
    await sessions.reconcileProjectFolders();
    return sessions;
  }

  /** Older registries can name the same project through a symlink or a linked worktree.
      Registration appends, so the last primary for that checkout owns its card and handoffs.
      Keep independent older conversations as history without inventing a subscription switch. */
  private async reconcileProjectFolders(): Promise<void> {
    const projects = this.data.projects;
    if (!projects?.length) return;
    const folders = new Set(projects.flatMap(p => p.registeredFolder ? [p.folder, p.registeredFolder] : [p.folder]));
    const roots = new Map<string, string>();
    await Promise.all([...folders].map(async folder => {
      const [root] = await projectFolders(folder).catch(() => []);
      if (root && root !== folder) roots.set(folder, root);
    }));
    const normalized = projects.map(p => {
      const folder = roots.get(p.folder) ?? p.folder;
      const registered = p.registeredFolder ?? p.folder;
      if (roots.get(registered) === folder) this.projectAliases.set(registered, folder);
      return folder === p.folder ? p : { ...p, folder, registeredFolder: registered };
    });
    const primary = new Map(normalized.filter(primaryOrchestrator).map(p => [p.folder, p.id]));
    const repaired = normalized.map(p =>
      primaryOrchestrator(p) && primary.get(p.folder) !== p.id ? { ...p, superseded: true as const } : p);
    if (repaired.every((p, i) => p === projects[i])) return;
    this.data = { ...this.data, projects: repaired };
    // A read-only volume can still open its chats. The next successful save includes the repair.
    await this.save().catch(err => process.stderr.write(`agent-canvas: could not save reconciled project folders: ${err}\n`));
  }

  globeChat(backend: BackendKey) { return this.data.globeChats?.[backend]; }
  /** The canvas agent's conversation per backend. */
  globeChats(): Readonly<Partial<Record<BackendKey, string>>> { return this.data.globeChats ?? {}; }

  recordGlobeChat(backend: BackendKey, id: string) {
    this.data = { ...this.data, globeChats: { ...this.data.globeChats, [backend]: id } };
    return this.save();
  }

  /** Forgets a backend's canvas conversation: the agent moved from it to another subscription. */
  dropGlobeChat(backend: BackendKey) {
    if (this.data.globeChats?.[backend] === undefined) return Promise.resolve();
    const { [backend]: _gone, ...rest } = this.data.globeChats;
    this.data = { ...this.data, globeChats: rest };
    return this.save();
  }

  conversations(): readonly ProjectChat[] { return this.data.projects ?? []; }

  /** The project's orchestrator by folder: its main conversation. */
  projectChats(): Record<string, string> {
    return Object.fromEntries(this.conversations().filter(primaryOrchestrator).map(p => [p.folder, p.id]));
  }

  project(folder: string): ProjectChat | undefined {
    const root = this.projectAliases.get(folder) ?? folder;
    return this.data.projects?.find(p => p.folder === root && primaryOrchestrator(p));
  }

  role(id: string): ProjectChat | undefined { return this.data.projects?.find(p => p.id === id); }

  recordProject(project: ProjectChat): Promise<void> {
    this.data = { ...this.data, projects: [...(this.data.projects ?? []).filter(p => p.id !== project.id && (historicalOrchestrator(p) || p.folder !== project.folder || p.profile !== project.profile || (!!p.profile && (p.connection !== project.connection || p.agent !== project.agent)))), project] };
    return this.save();
  }

  /** A project's orchestrator moved to another subscription: `to` is its conversation now, and
      the one it left stays readable (an orchestrator still, when reopened), marked as continued. */
  moveProject(from: string, to: { id: string; connection: ProjectChat['connection']; agent?: string }): Promise<void> {
    const projects = this.data.projects ?? [];
    const left = projects.find(p => p.id === from);
    if (!left || !primaryOrchestrator(left)) return Promise.reject(new Error('Only a project\'s orchestrator can move to another subscription.'));
    const next: ProjectChat = { id: to.id, folder: left.folder, connection: to.connection, ...(to.agent && { agent: to.agent }) };
    const kept = projects.filter(p => p.id !== from && p.id !== to.id);
    this.data = { ...this.data, projects: [...kept, { ...left, continuedIn: to.id }, next] };
    return this.save();
  }

  /** The newest switches first. */
  switches(): readonly Switch[] { return this.data.switches ?? []; }

  recordSwitch(s: Switch): Promise<void> {
    this.data = { ...this.data, switches: [s, ...(this.data.switches ?? [])].slice(0, MAX_SWITCHES) };
    return this.save();
  }

  started(): StartedSession[] {
    return this.data.started;
  }

  private startedFolders: { from: StartedSession[]; byId: Map<string, string> } | null = null;

  /** The folder this app started a session in (by card id), if it did. */
  startedIn(id: string): string | undefined {
    const from = this.data.started;
    if (this.startedFolders?.from !== from) this.startedFolders = { from, byId: new Map(from.map((s) => [s.id, s.cwd])) };
    return this.startedFolders.byId.get(id);
  }

  settings(id: string): ChatSettings {
    return this.data.settings[id] ?? { model: null, mode: null };
  }

  recordStarted(s: StartedSession, settings?: ChatSettings): Promise<void> {
    const started = [...this.data.started.filter((x) => x.id !== s.id), s].slice(-MAX_STARTED);
    this.data = { ...this.data, started };
    // Publish the initial choices synchronously, before a newer pick can arrive during the save.
    return settings ? this.setSettings(s.id, settings) : this.save();
  }

  setSettings(id: string, patch: Partial<ChatSettings>): Promise<void> {
    const { [id]: previous, ...rest } = this.data.settings;
    const prev = previous ?? { model: null, mode: null };
    const chatKind = patch.chatKind ?? prev.chatKind;
    const next: ChatSettings = { ...(chatKind && { chatKind }), model: patch.model !== undefined ? patch.model : prev.model, mode: patch.mode !== undefined ? patch.mode : prev.mode, ...((patch.effort !== undefined || prev.effort !== undefined) ? { effort: patch.effort !== undefined ? patch.effort : prev.effort } : {}), ...((patch.safety ?? prev.safety) !== undefined ? { safety: patch.safety ?? prev.safety } : {}) };
    // Losing Strict would resume an older chat at Auto. Keep its restrictions even outside
    // the recent window. Never extend the lifetime of a Full access grant this way.
    const entries = Object.entries({ ...rest, [id]: next })
      .filter(([, value], index, all) => index >= all.length - MAX_SETTINGS || value.safety === 'strict');
    this.data = { ...this.data, settings: Object.fromEntries(entries) };
    return this.save();
  }

  private save(): Promise<void> {
    const file = this.file;
    if (file === null) return Promise.resolve();
    this.chain = this.chain.catch(() => {}).then(() => saveJsonAtomic(file, this.data));
    return this.chain;
  }
}
