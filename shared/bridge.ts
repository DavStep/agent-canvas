// The page's only way into the main process: exposed as `window.canvas` by electron/preload.cts.
import type { AcpAgentConfig, AcpAgentView } from './acp.ts';
import type { AgentConnection } from './agentConnection.ts';
import type { AccountNotice, AccountReadRequest, AccountsView } from './account.ts';
import type { ApprovalAnswer, ChatState, ChatUpdate, ImageRef, ModelOption, ModeOption, Provider, SessionProvider } from './chat.ts';
import type { DirListing, FilePreview } from './files.ts';
import type { LayoutOp, Snapshot } from './types.ts';
import type { NoteImage } from './boardNotes.ts';
import type { RunOp } from './runs.ts';
import type { ThreadOp } from './threads.ts';
import type { UsagePeriod, UsageSummary } from './usage.ts';

/** `effort`: the thinking level, or null for the model's own default. `agent`: the ACP agent's
    id, for provider 'acp' (absent otherwise). */
export interface NewSessionRequest {
  provider: SessionProvider; cwd: string; model: string | null; effort: string | null; mode: string | null; text: string; images: ImageRef[];
  agent?: string;
  loginBinding?: string;
  /** The safety level picked (shared/safety.ts); absent: read from the mode, as before levels. */
  safety?: import('./safety.ts').SafetyLevel;
}
/** What the New session dialog offers for a provider before any chat exists, with its defaults
    (the owner's saved ones from Settings, where the provider still offers them). */
export interface ProviderOptions { models: ModelOption[]; model: string | null; effort: string | null; modes: ModeOption[]; mode: string }
/** A provider's model and thinking level for new sessions; null: the provider's own default. */
export interface SessionDefaults { model: string | null; effort: string | null }
export interface AppSettings {
  /** A draft choice for chats the owner creates. Absent preserves provider defaults. */
  newChatSafety?: import('./safety.ts').SafetyLevel;
  agentConnection: AgentConnection;
  /** The canvas agent runs on this named subscription profile (an ACP agent id) through its
      adapter; agentConnection is then that provider's login. Absent: on the connection itself. */
  agentProfile?: string;
  hiddenBackends?: AgentConnection[];
  agentKeys: Record<Provider, boolean>;
  openAtLogin: boolean;
  defaults: Record<Provider, SessionDefaults>;
  /** The models each provider's model menus list (ids); null: all of them. */
  shownModels: Record<Provider, string[] | null>;
  modelPermissions?: import("./modelPolicy.ts").ModelPermissions;
  modelCatalog?: Partial<Record<Provider, readonly import('./modelPolicy.ts').CatalogModel[]>>;
  modelCatalogErrors?: Partial<Record<Provider, string>>;
  /** The ACP agents configured, with what was found on this Mac (docs/acp.md). */
  acpAgents: AcpAgentView[];
  /** The known ACP agents Settings offers to add, likewise checked. */
  acpPresets: AcpAgentView[];
  /** When a usage limit that cut sessions off resets: ask (the default), or continue them automatically. */
  limitReset?: 'ask' | 'continue';
  /** Whether the planet in the Dock turns while the app runs (on unless turned off). */
  animateDockIcon?: boolean;
  /** Chats show a finished turn as its final answer, with the process folded above it (on unless
      turned off). */
  cleanAnswers?: boolean;
  composerSuggestions?: boolean;
  /** How agents are asked to write their replies (shared/communicationRules.ts); on by default. */
  communicationRules?: import('./communicationRules.ts').CommunicationRules;
}
/** What setSettings changes: only the parts given. */
export interface SettingsPatch {
  newChatSafety?: import('./safety.ts').SafetyLevel | null;
  agentConnection?: AgentConnection;
  /** null: back to the connection itself. */
  agentProfile?: string | null;
  hiddenBackends?: AgentConnection[];
  /** A key to keep in macOS Keychain, or null to delete the provider's key. */
  agentKey?: { provider: Provider; key: string | null };
  openAtLogin?: boolean;
  defaults?: Partial<Record<Provider, SessionDefaults>>;
  shownModels?: Partial<Record<Provider, string[] | null>>;
  modelPermissions?: import("./modelPolicy.ts").ModelPermissions;
  /** The whole list of ACP agents, replacing the saved one. */
  acpAgents?: AcpAgentConfig[];
  limitReset?: 'ask' | 'continue';
  animateDockIcon?: boolean;
  cleanAnswers?: boolean;
  composerSuggestions?: boolean;
  /** Whole: on or off, and the text (null: the default). */
  communicationRules?: import('./communicationRules.ts').CommunicationRules;
}
export type OwnerDelivery = 'queue' | 'steer' | { continueAt: number };

export interface CanvasBridge {
  onSnapshot(cb: (s: Snapshot) => void): () => void;
  layoutOp(op: LayoutOp): Promise<void>;
  reviewPlanStep(request: import('./planReview.ts').ReviewRequest): Promise<void>;
  markSeen(ids: string[]): Promise<void>;
  /** Abort on an interrupted session: it becomes a normal card and stays so; `undo` brings it back. */
  previewTakeover(id: string, at: number): Promise<import('./takeover.ts').TakeoverPreview>;
  confirmTakeover(id: string, at: number, digest: string): Promise<void>;
  retryTakeover(id: string, at: number): Promise<void>;
  dismissInterruption(sessionId: string, undo?: boolean): Promise<void>;
  openChat(sessionId: string): Promise<ChatState>;
  onChat(sessionId: string, cb: (u: ChatUpdate) => void): () => void;
  closeChat(sessionId: string): void;
  loadOlder(sessionId: string): Promise<void>;
  send(sessionId: string, text: string, images: ImageRef[], noteId?: string, delivery?: OwnerDelivery): Promise<void>;
  messageAction(op: import('./runs.ts').MessageAction): Promise<string | void>;
  interrupt(sessionId: string): Promise<void>;
  answerApproval(sessionId: string, approvalId: string, answer: ApprovalAnswer): Promise<void>;
  answerQuestion(sessionId: string, questionId: string, answers: Record<string, string>): Promise<void>;
  setModel(sessionId: string, model: string): Promise<void>;
  setMode(sessionId: string, mode: string): Promise<void>;
  onAccessRequest(origin: string, cb: (view: import('./accessRequest.ts').AccessRequest) => void): () => void;
  decideAccess(origin: string, request: string, decision: import('./accessRequest.ts').AccessDecision): Promise<void>;
  /** The owner's own pick of a safety level for a session (shared/safety.ts). Only the page calls
      this: nothing an agent can reach does, so a raise is always the owner's click. */
  setSafety(sessionId: string, level: import('./safety.ts').SafetyLevel): Promise<void>;
  moveHere(sessionId: string): Promise<boolean>;
  projectChoices(origin: string, kind: 'worker' | 'coordinator'): Promise<import('./projectConversations.ts').ProjectChoice[]>;
  projectChat(cwd: string): Promise<string | null>;
  /** Which of these absolute paths are folders on disk now: the New session dialog skips the rest. */
  existingFolders(paths: string[]): Promise<string[]>;
  /** `agent`: a named subscription profile's adapter, when the orchestrator runs on that login. */
  projectTask(cwd: string, text: string, images: ImageRef[], profile?: string, noteId?: string, connection?: AgentConnection, agent?: string): Promise<string>;
  cancelStart(key: string): Promise<boolean>;
  newSession(req: NewSessionRequest, after?: string, key?: string): Promise<string>; // the new card's id, planned while waiting
  /** Whether the canvas agent can run, and what it is connected to. */
  agentInfo(): Promise<{ connection: AgentConnection; agent?: string; available: boolean; reason: string | null }>;
  /** Every login an orchestrator can move its conversation to (the canvas agent's and each project's). */
  orchestratorBackends(): Promise<import('./agentConnection.ts').BackendChoice[]>;
  /** Moves an orchestrator's conversation to another login (a BackendKey) and answers the card id it
      goes on in. `resume`: its last turn was cut off by a limit, and the new login continues it. */
  switchOrchestrator(id: string, backend: string, resume: boolean): Promise<string>;
  /** The first message of a new conversation with the canvas agent: starts its session and returns the card id (later messages use send()). */
  /** `backend`: a BackendKey (a connection, or `<connection>|<profile>`); the selected one when absent. */
  startAgent(text: string, images: ImageRef[], profile?: string, backend?: string, noteId?: string): Promise<string>;
  /** The canvas agent's open_session: open this card as a click on it does, and travel to it. */
  onOpenSession(cb: (sessionId: string) => void): () => void;
  nativeRuntimes(): Promise<import('./runtimes.ts').RuntimeView[]>;
  updateRuntime(provider: Provider, scope: import('./runtimes.ts').RuntimeScope, expectedPath: string, expectedManager: string, target: string | null): Promise<string>;
  accounts(request?: AccountReadRequest): Promise<AccountsView>;
  signOutClaude(profile: string, identity: string): Promise<void>;
  /** Signs a Codex login out through Codex itself, as signOutClaude does for Claude. */
  signOutCodex(profile: string, identity: string): Promise<void>;
  /** Opens the provider's own sign-in in Terminal: the default login, or (with a name) a new
      profile whose folder and adapter main sets up. The command shown is for copying. */
  connectSubscription(provider: Provider, name?: string, existing?: string): Promise<{ command: string; opened: boolean; profileId?: string }>;
  /** Per-profile results for an interactive read, or an invalidation from a provider or wake. */
  onAccountsChanged(cb: (notice?: AccountNotice) => void): () => void;
  /** The provider's models and permission modes for a new session (for 'acp': the agent's, by id). */
  options(provider: SessionProvider, agent?: string): Promise<ProviderOptions>;
  /** The system folder picker, over the main window: the folder chosen, or null. */
  pickFolder(): Promise<string | null>;
  preview(cmd: PreviewCommand): Promise<PreviewState>;
  /** The preview's state whenever it changes on its own (a link followed, a load finished). */
  onPreview(cb: (s: PreviewState) => void): () => void;
  /** A zoom gesture or zoom key over the preview's page, for the canvas (the page never zooms itself). */
  onPreviewZoom(cb: (z: PreviewZoom) => void): () => void;
  openExternal(url: string): Promise<void>;                 // http(s), claude://, codex://, vscode://file/<absolute path>
  /** Whether a VS Code is registered for vscode:// links ("Open in editor"). */
  canOpenInEditor(): Promise<boolean>;
  getSettings(refreshModels?: boolean): Promise<AppSettings>;
  /** "Show in Terminal" (iTerm, VS Code…): brings the app a session owned elsewhere runs in to
      the front. Main finds the session's process and the app from the card id alone. */
  showHost(sessionId: string): Promise<void>;
  setSettings(s: SettingsPatch): Promise<void>;
  /** "Show in Finder" for a file sent with a message: selects it in a Finder window. */
  revealFile(path: string): Promise<void>;
  chatFile(session: string, item: string, file: string, action: import('./chatFiles.ts').ChatFileAction): Promise<import('./chatFiles.ts').ChatFileResult>;
  projectRunOutput(root: string, visible: boolean): Promise<void>;
  projectRunWatch(root: string, on: boolean): Promise<void>;
  onProjectRun(root: string, cb: (state: import('./projectRun.ts').ProjectRunState) => void): () => void;
  projectRunAction(root: string, action: import('./projectRun.ts').ProjectRunAction): Promise<void>;
  projectRunPreview(instance: string, root: string, cmd: RunPreviewCommand): Promise<PreviewState>;
  onRunGuest(instance: string, cb: (event: RunGuestGrant | { focus: true }) => void): () => void;
  onRunPreview(instance: string, cb: (state: PreviewState) => void): () => void;
  gitStatus(root: string): Promise<import('./projectGit.ts').GitStatus>;
  gitDiff(root: string, file: string): Promise<string>;
  gitAction(root: string, action: import('./projectGit.ts').GitAction): Promise<void>;
  /** The project explorer: one directory of a zone's folder (`root`, one the canvas shows), by a
      path relative to it ('' for the folder itself). Read-only, and confined to the folder. */
  listFiles(root: string, dir: string): Promise<DirListing>;
  /** The project explorer's preview of one file in a zone's folder, confined as listFiles is. */
  previewFile(root: string, file: string): Promise<FilePreview>;
  /** Keeps a copy of an image dropped or pasted on the board (its bytes), or fetched once from a
      dropped web address, in the app's data folder; answers with the copy's file name. */
  importBoardImage(source: BoardImageImport): Promise<{ file: string; name: string; mime: string }>;
  /** A board image as a chat takes one (PNG, JPEG, GIF or WebP up to 5 MB, resized if need be). */
  boardChatImage(itemId: string): Promise<{ name: string; mime: string; data: Uint8Array }>;
  /** Keeps a copy of a picture dropped, pasted or picked into a note (its bytes) in the app's
      data folder; answers with the picture, for the note's next editNote op. */
  importNoteImage(source: string | { url: string }, data?: Uint8Array): Promise<NoteImage>;
  /** A note's picture as a chat takes one (a note dragged into a message). */
  noteChatImage(noteId: string, imageId: string): Promise<{ name: string; mime: string; data: Uint8Array }>;
  /** Whether the system clipboard holds an image now (the board menu's "Paste image as note"). */
  clipboardHasImage(): Promise<boolean>;
  /** The clipboard's image kept as a note picture, or null when it holds none. */
  importClipboardImage(): Promise<NoteImage | null>;
  /** Links between sessions and their queued prompts ("B runs after A", shared/runs.ts); a refused
      change (a loop, a missing prompt) rejects with the reason. */
  runOp(op: RunOp): Promise<void>;
  /** An open-threads ticket dismissed, restored (the undo) or marked done (shared/threads.ts). */
  threadOp(op: ThreadOp): Promise<void>;
  /** Scheduled messages and routines (shared/schedule): the current state, then each change. */
  onSchedules(cb: (s: import('./schedule/types.ts').ScheduleState) => void): () => void;
  /** A change to the schedules; a refused one rejects with the reason. */
  scheduleOp(op: import('./schedule/types.ts').ScheduleOp): Promise<unknown>;
  /** The chats and project folders a schedule can go to, for the picker. */
  scheduleTargets(): Promise<import('./schedule/types.ts').ScheduleTargets>;
  /** Reusable workflows (shared/workflows.ts): the runs, then each change. */
  onWorkflows(cb: (s: import('./workflows.ts').WorkflowState) => void): () => void;
  /** Local project mind boards, reached from the project explorer. */
  listMindBoards: import('./mindBoards.ts').MindBoardsApi['list'];
  readMindBoard: import('./mindBoards.ts').MindBoardsApi['read'];
  updateMindBoard: import('./mindBoards.ts').MindBoardsApi['update'];
  removeMindBoard(root: string, id: string): Promise<void>;
  /** The file chooser's images and videos, placed where given (and in a frame, when named). */
  pickMindBoardMedia(root: string, id: string, at?: import('./mindBoards.ts').Placement): Promise<import('./mindBoards.ts').BoardView>;
  undoMindBoard(root: string, id: string): Promise<import('./mindBoards.ts').BoardView>;
  /** Show or hide a board on its project's zone, or size its tile. */
  setMindBoardTile(root: string, id: string, tile: import('./mindBoards.ts').BoardTile): Promise<import('./mindBoards.ts').BoardTile>;
  /** Pasted or dropped images and videos, as bytes. */
  importMindBoardMedia(root: string, id: string, files: import('./mindBoards.ts').IncomingMedia[], at?: import('./mindBoards.ts').Placement): Promise<import('./mindBoards.ts').BoardView>;
  /** Any board saved, by the owner or an agent; an open editor for it reads it again. */
  onMindBoard(cb: (change: import('./mindBoards.ts').BoardChange) => void): () => void;
  /** A board's comment threads, and a change to them (add, reply, resolve, reopen, remove). */
  mindBoardComments(root: string, id: string): Promise<import('./mindBoards.ts').BoardComment[]>;
  commentMindBoard(root: string, id: string, patch: import('./mindBoards.ts').CommentPatch): Promise<import('./mindBoards.ts').BoardComment[]>;
  /** What the owner has selected on a board, for the design tools' "the selection" (docs/design-mcp.md). */
  selectMindBoard(root: string, id: string, nodes: string[]): void;
  /** Settings → Workflows and the board's step actions; a refusal rejects with its reason. */
  workflows(req: import('./workflows.ts').WorkflowRequest): Promise<import('./workflows.ts').WorkflowReply>;
  /** Account → Local activity history: the tokens the canvas agent and orchestrators used against the work, for a period. */
  usage(period: UsagePeriod): Promise<UsageSummary>;
  /** What macOS has allowed the app (shared/permissions.ts), read without making macOS ask. */
  permissions(): Promise<import('./permissions.ts').PermissionsView>;
  /** The permissions sheet's button: a test notification (macOS asks on the first one), or the
      permission's System Settings pane when macOS will not ask again. Answers the state after. */
  askPermission(kind: import('./permissions.ts').PermissionKind): Promise<import('./permissions.ts').PermissionsView>;
  /** The top bar's "Update ready" (shared/appUpdate.ts): the current state, then each change. */
  onAppUpdate(cb: (s: import('./appUpdate.ts').AppUpdateState) => void): () => void;
  /** The button: rebuilds, quits (busy sessions finish first), installs and reopens the app. */
  /** "Update ready": starts the update; while it waits for busy sessions, `install-now`
      quits at once (interrupting them) and `cancel` stops it. */
  updateApp(action?: UpdateAction): Promise<void>;
  /** Settings → Knowledge: a project's knowledge base (shared/knowledge.ts); a refusal rejects with its reason. */
  knowledge(req: import('./knowledge.ts').KnowledgeRequest): Promise<import('./knowledge.ts').KnowledgeReply>;
}
export type BoardImageImport = { kind: 'bytes'; name: string; data: Uint8Array } | { kind: 'url'; url: string };
/** A dropped, pasted or picked file's path on disk ('' when it has none, like a pasted
    screenshot): `window.canvasFiles`, synchronous, read in the preload. */
export interface CanvasFiles { pathForFile(file: File): string }
export interface PreviewRect { x: number; y: number; width: number; height: number }
export type PreviewCommand =
  | { kind: 'show'; bounds: PreviewRect | null; clip?: PreviewRect; zoom?: number; viewport?: { width: number; height: number } }
  // `typed`: the owner typed the address. Otherwise only http://localhost:<port> and
  // http://127.0.0.1:<port> open (the main process decides).
  // `fresh`: a switch to another session's page; it opens in a new view (no history), hidden until its first load stops.
  | { kind: 'navigate'; url: string; typed: boolean; fresh?: boolean } | { kind: 'back' } | { kind: 'reload' }
  // Empties the pane (the view is closed; the next page gets a new one) when the chat moves to a session with no page.
  | { kind: 'clear' };
export interface RunGuestGrant { src: string; partition: string }
export type RunPreviewCommand = { kind: 'open' | 'clear' | 'reload' } | { kind: 'visible'; visible: boolean };
export interface PreviewState { device?: 'phone' | 'desktop'; url: string | null; canGoBack: boolean; loading: boolean; error: string | null }
/** Zoom over the preview's page, in the canvas page's CSS pixels (client coordinates): a ⌘/Ctrl
    wheel or a pinch at a point, or ⌘= / ⌘- / ⌘0 with the page focused (at the page's middle). */
export type PreviewZoom =
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  | { kind: 'key'; key: 'in' | 'out' | 'reset'; x: number; y: number };
/** Owner actions in the app update popover. */
export type UpdateAction = 'review' | 'check' | 'start' | 'install-now' | 'cancel' | 'queue' | 'unqueue';
