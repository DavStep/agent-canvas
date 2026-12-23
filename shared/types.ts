import type { AgentRequest } from './agentRequests.ts';
import type { Handoff } from './delegation.ts';
import type { OpenThread } from './threads.ts';
import type { ZoneSize } from './zoneSize.ts';
import type { ZoneIcon } from './zoneAppearance.ts';
import type { ProviderBanner } from './banners.ts';
import type { AcpBadge } from './acp.ts';
import type { Owner, Provider, SessionProvider } from './chat.ts';
import type { BoardItem, ItemOp } from './boardItems.ts';
import type { NoteItem, NoteOp } from './boardNotes.ts';
import type { RunView } from './runs.ts';
import type { SlotOp, ZoneSlots } from './cardSlots.ts';

export type SessionState = 'working' | 'needs_you' | 'idle' | 'unknown';
/** 'terminal': a CLI sitting on a dialog in its own terminal (a startup or login prompt), with
    no permission or question pending in its transcript. */
export type NeedKind = 'permission' | 'question' | 'reply' | 'terminal' | 'interrupted';
/** Why a session's last turn stopped before it finished, when the owner did not stop it: a usage
    or rate limit, an error (an API or network failure, a crash), or the process gone mid-turn. */
export interface SessionInterruption {
  turnId?: string;
  kind: 'limit' | 'error' | 'killed';
  /** What happened, in the provider's words when it gave some. */
  reason: string;
  /** When it stopped (epoch ms). An Abort dismisses it up to this time. */
  at: number;
  /** When a usage limit resets (epoch ms), when known. */
  resetsAt: number | null;
  /** Ordinary Codex account quota, distinct from transient rate or capacity errors. */
  codexUsage?: 'blocked' | 'available';
}
export interface SubagentView { id: string; type: string; description: string; state: 'working' | 'done' }
/** Where a session another program runs lives, told from `ps` alone (its process's ancestors):
    the app's name ("Terminal", "iTerm", "VS Code", "Claude app"…), or null when none is known;
    the session's tty; and whether "Show in <app>" can bring that app to the front. */
export interface SessionHost { app: string | null; tty: string | null; showable: boolean }
export interface RunStep {
  kind: 'read' | 'search' | 'edit' | 'command' | 'tool';
  label: string;
  status: 'done' | 'failed' | 'running';
  durationMs?: number;
  path?: string; // Exact target of a reported edit, when the provider supplies one.
}
export interface SessionView {
  /** Local card identity across the switch to a provider id. Never saved in layout. */
  launchKey?: string;
  launchStatus?: 'Starting' | 'Queuing' | 'Started' | 'Failed' | 'Cancelled';
  /** Display only. Never changes the recorded outcome or check evidence. */
  ownerChecked?: true;
  canTakeover?: true;
  takeover?: import('./takeover.ts').TakeoverLink;
  chatKind?: import('./chatKind.ts').ChatKind;
  id: string;              // canvas identity, namespaced for Codex
  provider: SessionProvider;
  /** The ACP agent running it (provider 'acp'): the card's badge and creature. */
  acp?: AcpBadge;
  hostId: string | null;   // provider's desktop link target
  name: string;            // '' when the app gave none
  cwd: string;
  folder: string;          // zone key from folderOf(cwd); '' means "No folder"
  state: SessionState;
  need: NeedKind | null;   // non-null exactly when state is 'needs_you'
  /** Set exactly when need is 'interrupted' (shared/interruption.ts). */
  interruption?: SessionInterruption;
  activity: string | null;
  recentSteps?: RunStep[];    // up to two tool calls from the latest turn, oldest first
  /** A provider-recorded stop without evidence of worker loss. */
  stopped?: true;
  providerTurnId?: string;
  rawStatus: string;
  /** Latest completed Claude turn confirmed by its transcript. */
  completedAt?: number;
  stateSince: number;      // epoch ms
  startedAt: number;       // epoch ms
  branch: string | null;
  model: string | null;
  /** The safety level picked for it here (shared/safety.ts), or the one its saved mode stands for;
      absent: Auto, or a session with no level (the app's own coordinators). */
  safety?: import('./safety.ts').SafetyLevel;
  /** The thinking level it runs at, when known (saved chat settings, Codex's thread); absent: unknown. */
  effort?: string | null;
  /** Latest provider user-message timestamp, when observed. May include a delegated prompt. */
  lastPromptAt?: number;
  lastPrompt: string | null;   // at most 2000 chars
  lastAnswer: string | null;   // at most 2000 chars
  /** The last words of an answer longer than lastAnswer keeps, so a closing question still shows (shared/attention.ts). */
  answerEnd?: string;
  /** What the last turn made for the owner to look at: image and video files that exist and were
      written in that turn, screenshots a tool returned, a running preview (server/adapter/look.ts). */
  look?: LookItem[];
  /** The sessions the last turn handed its work to (shared/delegation.ts): a delegated turn, done. */
  handoffs?: Handoff[];
  /** Set when need is 'question' because the last finished answer asks the owner a question as its
      own block (shared/outcome.ts openQuestion): the session is idle and takes a message, which
      clears it. Not a prompt held open mid-turn (shared/attention.ts holdsTurn). */
  askedInAnswer?: true;
  /** What the last finished turn amounts to (shared/outcome.ts): changed, planned, answered or
      blocked, and where its work went. Absent while unknown. */
  outcome?: import('./outcome.ts').Outcome;
  subagents: SubagentView[];
  owner: Owner;            // 'elsewhere' for live sessions not run here; 'nobody' for recent idle ones
  ownerNote: string | null;   // e.g. "Released in about a minute" while a session let go here is still held
  host: SessionHost | null;   // set for a Claude session owned elsewhere whose process could be traced
}
/** One thing a finished turn made to look at. `path`: a file on disk (absolute); `url`: a running
    preview; neither: a screenshot a tool returned inline, seen only in the conversation. */
export interface LookItem { kind: 'image' | 'video' | 'preview'; path?: string; url?: string }
export interface ZoneLayout {
  id: string; name: string; kind: 'folder' | 'custom';
  folder: string | null;       // set for kind 'folder'
  x: number | null; y: number | null;   // null until the page places it
  size?: ZoneSize;             // absent when the zone fits its contents automatically
  hueIndex: number;            // 0-5 chart tokens in creation order, 6 = quiet grey, never reassigned
  color?: string;              // hex override of the assigned chart color
  icon?: ZoneIcon;             // square on older layouts
  /** An explicitly selected icon, even if identical to a legacy placeholder. */
  iconChosen?: true;
  /** A folder zone the owner removed, and when (epoch ms): its sessions stay off the canvas until
      one of them is working, needs the owner, or changes state after this. */
  hiddenAt?: number;
  /** The folder on disk a folder zone stands for, when known (the canvas agent added it, or a task
      was started in it): such a zone is drawn even before any session has run there. */
  path?: string;
}
export interface Layout {
  version: 1; zones: ZoneLayout[]; assignments: Record<string, string>; // sessionId -> zoneId
  /** Chats removed from this canvas, keyed by provider session ID. Titles identify them when restoring. */
  archivedChats?: Record<string, string>;
  /** Images (and other things) kept on the board, free or in a zone (shared/boardItems.ts); absent on older layouts. */
  items?: BoardItem[];
  /** Each zone's card slots, by zone id (shared/cardSlots.ts); absent on older layouts. */
  slots?: Record<string, ZoneSlots>;
  /** The owner's notes, free on the board or in a zone (shared/boardNotes.ts); absent on older layouts. */
  notes?: NoteItem[];
}
export interface ActivityEntry {
  sessionId: string;
  name: string;
  folder: string;
  kind: NeedKind;
  at: number;
  /** Provider state timestamp, which can precede an engine's observed request. */
  sourceAt: number;
}
/** One conversation with the canvas agent, as its panel's thread menu lists it. */
export interface AgentThread {
  connection?: import('./agentConnection.ts').AgentConnection;
  state?: SessionView['state'];
  id: string;
  /** The app's name for it, or its first message; '' when it has neither. */
  name: string;
  startedAt: number;
  /** When its state last changed. */
  lastAt: number;
}

/** The agent's conversations as the menu lists them: newest activity first, at most `max`. */
export function agentThreads(views: readonly SessionView[], max = 30): AgentThread[] {
  return [...views].sort((a, b) => Math.max(b.stateSince, b.startedAt) - Math.max(a.stateSince, a.startedAt)).slice(0, max)
    .map((v) => ({ id: v.id, name: v.name, startedAt: v.startedAt, lastAt: Math.max(v.stateSince, v.startedAt) }));
}

export type AssignmentQueue = Pick<import('./runs.ts').QueuedRun, 'after' | 'mode'>;
export interface AssignmentEvidence {
  activation?: import('./activation.ts').Activation;
  completedAt: number;
  outcome: import('./outcome.ts').Outcome;
  report?: NonNullable<ReturnType<typeof import('./chatKind.ts').infraResult>>;
  walkthroughPassed?: true;
}
export interface WorkerAssignment {
  /** The latest Continue submission. The plan retains the original assignment id. */
  attemptId?: string;
  evidence?: AssignmentEvidence;
  superseded?: true;
  operation?: import('./operations.ts').OperationRef;
  activity?: string;
  reason?: string;
  working?: true;
  title?: string;
  queue?: AssignmentQueue;
  id: string;
  origin: string;
  worker: string;
  at: number;
  outcome: 'finished' | 'blocked' | 'stopped' | 'interrupted' | 'permission' | 'unknown' | 'pending';
}

export interface Snapshot {
  /** Pending New session requests whose provider id is already known. */
  launching?: Record<string, string>;
  /** Monotone within a main process, including pushes in the same millisecond. */
  sequence?: number;
  scriptWorkflows?: import('./scriptWorkflow.ts').ScriptWorkflow[];
  operationRequests?: import('./operations.ts').RequestActivity[];
  workerAssignments?: WorkerAssignment[];
  /** The canvas agent's conversation per backend (agentConnection.ts BackendKey: a connection, or a named profile on its login). */
  globeChats?: Partial<Record<import('./agentConnection.ts').BackendKey, { id: string; state?: SessionView['state']; need?: SessionView['need'] }>>;
  agentRequests?: AgentRequest[];
  activityLog?: ActivityEntry[];
  generatedAt: number; demo: boolean; sessions: SessionView[]; layout: Layout;
  /** Why a provider's cards cannot work fully now (e.g. "Codex not found", signed out), or null;
      `blocking` tells a reason that stops sending from a warning. */
  banners: Record<Provider, ProviderBanner | null>;
  /** The canvas agent's session, kept out of `sessions`; absent before its first message. */
  agent?: SessionView | null;
  /** Every conversation with the canvas agent, newest first (its panel's thread menu); absent before the first. */
  agentThreads?: AgentThread[];
  /** Project folder to persistent orchestrator chat, including chats outside the recent session list. */
  projectChats?: Record<string, string>;
  projectConversations?: readonly import('./projectConversations.ts').ProjectConversation[];
  /** The newest orchestrator moves between subscriptions (Switch subscription). */
  orchestratorSwitches?: import('./projectConversations.ts').OrchestratorSwitch[];
  /** Queued runs and the links they wait on ("B runs after A", shared/runs.ts); absent: none. */
  runs?: RunView[];
  /** Project capacity by versioned primary checkout path, or legacy display label. */
  maxRunning?: Record<string, number>;
  /** Questions left open in chats the owner moved on from, newest first (shared/threads.ts); absent: none. */
  openThreads?: OpenThread[];
  /** Each agent's current plan, by the chat that posted it (shared/plans.ts); absent: none. */
  plans?: import('./plans.ts').BoardPlan[];
  /** The version of the app this Mac runs, when it is an installed build: plan steps that install are
      done once it runs what was released (shared/plans.ts). */
  appVersion?: string;
}
export type LayoutOp =
  | { type: 'resizeZone'; id: string; size: ZoneSize | null }
  | { type: 'moveZone'; id: string; x: number; y: number }
  | { type: 'createZone'; name: string }
  | { type: 'renameZone'; id: string; name: string }
  | { type: 'setZoneIcon'; id: string; icon: ZoneIcon; iconChosen?: true }
  | { type: 'editZone'; id: string; name: string; color: string; icon: ZoneIcon; iconChosen?: true }
  | { type: 'deleteZone'; id: string }
  /** Removes a folder zone from the canvas at `at` (epoch ms), or brings it back with null. */
  | { type: 'hideZone'; id: string; at: number | null }
  /** A zone for a folder on disk (an absolute path), before any session has run there: creates
      `folder:<name>`, or brings a removed one back, and records the path on it. */
  | { type: 'addFolderZone'; path: string }
  | { type: 'archiveChat'; id: string; title: string | null } // null restores the chat
  | { type: 'assign'; sessionId: string; zoneId: string | null }
  | ItemOp
  | SlotOp
  | NoteOp;
