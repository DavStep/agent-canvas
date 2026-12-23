// CodexEngine: Codex chats driven through the one `codex app-server`. Each open thread keeps its
// ChatState (changed only through applyUpdate), the server requests waiting on the owner, and
// the running turn. Session ids are Codex thread ids. The engine never archives a thread.
import { submissionKey } from '../../../shared/operations.ts';
import { completeQuestionAnswers } from '../../../shared/chat.ts';
import type { CodexTurnLedger } from './turnLedger.ts';
import { commandInfo, literalShellSource } from '../approvalInfo.ts';
import { hash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderAccount, UsageWindow } from '../../../shared/account.ts';
import { MISSING_BANNER, NO_ANSWER_BANNER, NOT_STARTED_BANNER } from '../../../shared/banners.ts';
import type { NewSessionRequest, ProviderOptions } from '../../../shared/bridge.ts';
import type {
  ApprovalAnswer, ChatItem, ChatState, ChatUpdate, ImageRef, ModelOption, ModeOption, Owner, Question,
} from '../../../shared/chat.ts';
import type { SessionInterruption, SessionView } from '../../../shared/types.ts';
import { codexFailure } from '../../interruptions.ts';
import { profileUpdate, applyEngineUpdate, applyUpdate, capChatItem } from '../chatLog.ts';
import type { ProjectProfile } from '../../agent/project.ts';
import type { BusySession, Engine, StartOptions } from '../engine.ts';
import type { OwnerAsk, SessionToolsOffer, StdioServer } from '../../browser/offer.ts';
import { withRules } from '../../../shared/communicationRules.ts';
import { withCanvasThread } from '../../agent/tools.ts';
import { canvasToolsStdio } from '../../agent/toolsMcp.ts';
import { backgroundDefinitions } from '../../agent/background.ts';
import { CODEX_AGENT_TOOLS, callCanvasTool, codexAgentOptions, type CodexCanvasAgent } from '../../agent/codex.ts';
import type { DynamicToolCallParams } from './protocol/v2/DynamicToolCallParams.ts';
import { codexItems, itemUpdates, questionReply, unwrapShell } from './map.ts';
import type { McpServerElicitationRequestParams } from './protocol/v2/McpServerElicitationRequestParams.ts';
import type { AskForApproval } from './protocol/v2/AskForApproval.ts';
import type { CommandExecutionApprovalDecision } from './protocol/v2/CommandExecutionApprovalDecision.ts';
import type { ConfigReadResponse } from './protocol/v2/ConfigReadResponse.ts';
import type { CommandExecutionRequestApprovalParams } from './protocol/v2/CommandExecutionRequestApprovalParams.ts';
import type { FileChangeRequestApprovalParams } from './protocol/v2/FileChangeRequestApprovalParams.ts';
import type { GetAccountRateLimitsResponse } from './protocol/v2/GetAccountRateLimitsResponse.ts';
import type { GetAccountResponse } from './protocol/v2/GetAccountResponse.ts';
import type { LogoutAccountResponse } from './protocol/v2/LogoutAccountResponse.ts';
import type { ModelListResponse } from './protocol/v2/ModelListResponse.ts';
import type { RateLimitWindow } from './protocol/v2/RateLimitWindow.ts';
import type { SandboxMode } from './protocol/v2/SandboxMode.ts';
import type { SandboxPolicy } from './protocol/v2/SandboxPolicy.ts';
import type { QueuedSubmission } from './protocol/v2/QueuedSubmission.ts';
import type { Thread } from './protocol/v2/Thread.ts';
import type { ThreadAttachmentListResponse } from './protocol/v2/ThreadAttachmentListResponse.ts';
import type { TurnPlanUpdatedNotification } from './protocol/v2/TurnPlanUpdatedNotification.ts';
import type { ThreadPredictionUpdatedNotification } from './protocol/v2/ThreadPredictionUpdatedNotification.ts';
import type { ThreadLoadedListResponse } from './protocol/v2/ThreadLoadedListResponse.ts';
import type { ThreadReadResponse } from './protocol/v2/ThreadReadResponse.ts';
import type { ThreadResumeResponse } from './protocol/v2/ThreadResumeResponse.ts';
import type { ThreadStartResponse } from './protocol/v2/ThreadStartResponse.ts';
import type { ThreadTurnsListResponse } from './protocol/v2/ThreadTurnsListResponse.ts';
import type { ToolRequestUserInputParams } from './protocol/v2/ToolRequestUserInputParams.ts';
import type { ToolRequestUserInputResponse } from './protocol/v2/ToolRequestUserInputResponse.ts';
import type { Turn } from './protocol/v2/Turn.ts';
import type { TurnError } from './protocol/v2/TurnError.ts';
import type { TurnStartResponse } from './protocol/v2/TurnStartResponse.ts';
import { RpcError, type RpcClient } from './rpc.ts';
import os from 'node:os';
import { levelForMode, levelOfMode, modeFor, type SafetyLevel } from '../../../shared/safety.ts';
import { CODEX_STRICT_PROFILE, CODEX_STRICT_READ_PROFILE, codexStrictStart } from '../../safety/providers.ts';
import { CodexMissingError, CodexServer, CodexStartError, defaultSpawn, type SpawnLike } from './server.ts';
import { titleFromPreview } from './title.ts';

export { MISSING_BANNER, NO_ANSWER_BANNER, NOT_STARTED_BANNER, READ_ONLY_BANNER } from '../../../shared/banners.ts';
export const QUITTING = 'Agent canvas is quitting';
const PAGE = 200;
const TURNS_PER_REQUEST = 50;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const POLL_MS = 2_000;
/** Turns re-read when a read-only chat's thread changed: the one being written and the one before. */
const RECENT_TURNS = 2;
/** updatedAt counts whole seconds, so a write in the same second as our last look would be missed;
    while the thread changed this recently, the newest turns are re-read anyway. */
const RECENT_WRITE_S = 3;
/** What `thread/resume` answers (code -32600) when another process holds the thread. */
const WRITER_ERROR = /already has an active writer/;

type ModeId = 'read-only' | 'auto' | 'full-access';
const MODES: ModeOption[] = [{ id: 'read-only', label: 'Read only' }, { id: 'auto', label: 'Auto' }, { id: 'full-access', label: 'Full access' }];
const PRESETS: Record<ModeId, { approvalPolicy: AskForApproval; sandbox: SandboxMode; sandboxPolicy: SandboxPolicy }> = {
  'read-only': { approvalPolicy: 'on-request', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly', networkAccess: false } },
  auto: {
    approvalPolicy: 'on-request', sandbox: 'workspace-write',
    sandboxPolicy: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
  },
  'full-access': { approvalPolicy: 'never', sandbox: 'danger-full-access', sandboxPolicy: { type: 'dangerFullAccess' } },
};
const isMode = (m: string): m is ModeId => Object.hasOwn(PRESETS, m);

/** `availableDecisions` is an experimental field (we initialize with experimentalApi), so the
    stable generated params lack it. */
type CommandApproval = CommandExecutionRequestApprovalParams & { availableDecisions?: CommandExecutionApprovalDecision[] | null };

interface Decisions { always: CommandExecutionApprovalDecision | null; deny: CommandExecutionApprovalDecision; alwaysLabel: string | null }

interface Pending {
  kind: 'approval' | 'question';
  rpc: RpcClient;
  rpcId: number | string;
  toolItemId: string | null;
  decisions: Decisions | null;
  cancelOnExpiry?: boolean;
  onDismiss?(): void;
  /** An ask of the app's own (askOwner): no server request waits on it, `reply` only settles a
      promise here, and `rpcId` is one no request of Codex's has. */
  local?: boolean;
  reply(result: unknown): void;
}

const permitsMcpPrompt = (policy: unknown) => policy === 'untrusted' || policy === 'on-request' ||
  (typeof policy === 'object' && policy !== null && (policy as { granular?: { mcp_elicitations?: boolean } }).granular?.mcp_elicitations === true);

interface ThreadRun {
  projectPrompts?: boolean;
  project?: ProjectProfile;
  captureRequest?: number;
  id: string;
  state: ChatState;
  emit: ((u: ChatUpdate) => void) | null;
  /** The server process it is loaded on, while this app owns it. */
  rpc: RpcClient | null;
  turnId: string | null;
  lastTurnId: string | null;
  /** The turn the owner pressed Stop on: its interrupted end is no interruption. */
  manualStopId?: string;
  /** Server requests waiting on the owner, by chat item id. */
  pending: Map<string, Pending>;
  sendingAnswers: Set<string>;
  answerDelivery?: Promise<void>;
  /** Items read from history but not shown yet (older than the page, local images not inlined),
      and whether more turns exist. */
  older: ChatItem[];
  cursor: string | null;
  more: boolean;
  /** How a read-only chat reads: pages of turns, or (if the server refuses that for a thread it
      does not hold) the whole thread once on open and again only when it changed. */
  reads: 'turns' | 'whole';
  /** The last updatedAt and status a read-only chat's poll saw. */
  lastUpdatedAt: number | null;
  lastStatus: string | null;
  checkingTerminal?: string;
  /** The shown mode is binding: sent as a preset with the next turn/start, and kept over the
      thread's own sandbox on a resume. Set by a pick here (or main's restore of a saved one). */
  modeChanged: boolean;
  /** The owner picked a mode here (or main restored a saved one): a resume, eager or lazy, keeps
      it rather than the thread's own sandbox. */
  modePicked: boolean;
  /** The thread was started or resumed here with Strict's permissions profiles defined on it, so
      a turn can name one. A thread already loaded when Strict was picked has none until it is
      next resumed: its turns then get Strict's approval policy and the plain sandbox preset. */
  strictReady: boolean;
  /** What the turn that is running started under, when this app started it. Codex takes approval
      policy and sandbox per turn: a pick made while it runs reaches only the next one. */
  turnUnder: { mode: string; safety: SafetyLevel | undefined } | null;
  /** The preset the running turn was started with, checked against what Codex says it applied. */
  sentPreset: ModeId | null;
  /** A turn/start of this app's own is on its way: the turn that starts is the one it asked for. */
  starting?: boolean;
  /** Resume with the recorded or selected model. A display fallback is not a selection. */
  modelChosen: boolean;
  /** The thinking level picked when the chat started here: sent with each turn/start (null: the model's own). */
  effort?: string | null;
  poll: NodeJS.Timeout | null;
  /** Fixed-size fingerprints of the saved items a read-only chat has seen. */
  seen: Map<string, string>;
}

export interface CodexEngineOptions {
  turnLedger?: CodexTurnLedger;
  onTaskUpdate?(sessionId: string, update: ChatUpdate, state?: ChatState, interrupted?: boolean): void;
  agent?: CodexCanvasAgent;
  codexPath: string | null;
  /** Recheck installed binaries before each new app-server process. */
  resolveCodexPath?: () => Promise<string | null>;
  spawn?: SpawnLike;
  now?: () => number;
  /** How often a read-only (elsewhere) chat re-reads its history. */
  pollMs?: number;
  /** How long the app server's handshake may take (15 s by default). */
  handshakeMs?: number;
  /** Usage changed (account/rateLimits/updated): the profile page may want account() again. */
  onAccountChanged?: () => void;
  /** Whether another program writes the thread now (the store's call, as of its last poll): such
      a chat opens read-only and is followed. */
  elsewhere?: (threadId: string) => boolean;
  /** The environment the app server runs with (childEnv by default). */
  env?: Record<string, string>;
  /** How long a request may wait for its answer (60 s by default). */
  requestTimeoutMs?: number;
  /** The safety level saved for a thread (shared/safety.ts), or null when none was: asked when a
      chat opens, so a resumed thread keeps its level. undefined: it has none to pick. */
  safetyOf?: (threadId: string) => SafetyLevel | null | undefined;
  /** The owner's home folder, where Strict's profile looks for secrets (os.homedir() by default). */
  home?: string;
  /** The owner's communication rules in force now, or null: read at each thread start and resume. */
  rules?: () => string | null;
  /** The app's own tools for a work thread (the browser desk and others, server/browser/offer.ts):
      stdio MCP servers Codex starts for the thread. Asked at thread/start and thread/resume. */
  sessionTools?: SessionToolsOffer;
}

/** A thread/start or thread/resume request with the owner's communication rules added to its
    developer instructions, after any it already has (the canvas agent's own come first and win).
    The text travels as one JSON-RPC string value; no file or global config is touched. */
export function withRulesParams<T extends object>(params: T, rules: string | null, configured?: string | null): T & { developerInstructions?: string } {
  if (rules === null) return params;
  // A thread's developer instructions replace the config's: the owner's own (config.toml's
  // developer_instructions) are kept first when the thread brings none of its own.
  const own = (params as { developerInstructions?: string | null }).developerInstructions ?? configured;
  return { ...params, developerInstructions: withRules(own, rules) };
}

const isWriterError = (e: unknown): boolean => e instanceof RpcError && WRITER_ERROR.test(e.message);

/** 300 → "5 h", 10080 → "Weekly", other whole days → "<n> d", else hours. */
export function windowLabel(mins: number | null): string {
  if (mins === null) return 'Usage';
  if (mins === 10080) return 'Weekly';
  if (mins % 1440 === 0) return `${mins / 1440} d`;
  return `${Math.round((mins / 60) * 10) / 10} h`;
}

/** Codex wraps upstream API errors as a JSON string; the owner wants the message inside. */
function errorText(error: TurnError | null): string {
  if (!error) return 'The turn failed';
  try {
    const inner = JSON.parse(error.message) as { error?: { message?: unknown }; message?: unknown };
    const message = inner.error?.message ?? inner.message;
    if (typeof message === 'string' && message !== '') return message;
  } catch {
    // Plain text already.
  }
  return error.message;
}

function decisionsFor(params: CommandApproval): Decisions {
  const offered = params.availableDecisions ?? null; // absent on older servers: the standard set
  const has = (d: string) => offered === null || offered.includes(d as CommandExecutionApprovalDecision);
  const amendment = offered?.find((d): d is Extract<CommandExecutionApprovalDecision, { acceptWithExecpolicyAmendment: unknown }> =>
    typeof d === 'object' && 'acceptWithExecpolicyAmendment' in d);
  if (has('acceptForSession')) return { always: 'acceptForSession', deny: has('decline') ? 'decline' : 'cancel', alwaysLabel: 'this session' };
  const prefix = amendment?.acceptWithExecpolicyAmendment.execpolicy_amendment.join(' ');
  return {
    always: amendment ?? null,
    deny: has('decline') ? 'decline' : 'cancel',
    alwaysLabel: amendment ? `your Codex rules, permanently (not just this session): commands starting with \`${prefix}\`` : null,
  };
}

/** The preset nearest the owner's own Codex config (config.toml): what a new chat shows chosen.
    Started with it, a chat gets no preset at all, so the config applies exactly as written. */
function configMode(config: { sandbox_mode: SandboxMode | null }): ModeId {
  if (config.sandbox_mode === 'danger-full-access') return 'full-access';
  if (config.sandbox_mode === 'read-only') return 'read-only';
  return 'auto';
}

/** What the Permissions menu calls a mode at a level. */
function permissionsLabel(mode: string, safety: SafetyLevel | undefined): string {
  const label = MODES.find((m) => m.id === mode)?.label ?? mode;
  if (safety !== 'strict') return label;
  return mode === 'read-only' ? `Strict (${label})` : 'Strict';
}

/** Whether a plain "accept" is among what Codex offers for a command (absent: the standard set). */
function offersAccept(params: CommandApproval): boolean {
  return params.availableDecisions == null || params.availableDecisions.includes('accept');
}

function modeOf(sandbox: SandboxPolicy | null | undefined): ModeId {
  if (sandbox?.type === 'readOnly') return 'read-only';
  if (sandbox?.type === 'dangerFullAccess') return 'full-access';
  return 'auto';
}

async function readImage(file: string, mime: string): Promise<ImageRef | string> {
  try {
    if ((await fs.stat(file)).size > MAX_IMAGE_BYTES) return `Image not shown (over 5 MB): ${path.basename(file)}`;
    return { mime, dataUrl: `data:${mime};base64,${(await fs.readFile(file)).toString('base64')}` };
  } catch {
    return `Image not shown (cannot read it): ${path.basename(file)}`;
  }
}

/** The page cannot load file: URLs, so local images become data URLs, or a notice beside the
    message when the file is too big or gone. */
async function inlineImages(items: ChatItem[]): Promise<ChatItem[]> {
  const local = (i: ChatItem) => i.kind === 'user' && i.images.some((img) => img.dataUrl.startsWith('file:'));
  if (!items.some(local)) return items;
  const out: ChatItem[] = [];
  for (const item of items) {
    if (item.kind !== 'user' || !local(item)) {
      out.push(item);
      continue;
    }
    const images: ImageRef[] = [];
    const notices: ChatItem[] = [];
    for (const [n, img] of item.images.entries()) {
      const shown = img.dataUrl.startsWith('file:') ? await readImage(fileURLToPath(img.dataUrl), img.mime) : img;
      if (typeof shown === 'string') notices.push({ kind: 'notice', id: `${item.id}:image:${n}`, at: item.at, level: 'warn', text: shown });
      else images.push(shown);
    }
    out.push({ ...item, images }, ...notices);
  }
  return out;
}

const historyFingerprint = (item: ChatItem): string => hash('sha256', JSON.stringify(item), 'base64');

export class CodexEngine implements Engine {
  readonly provider = 'codex' as const;
  readonly interruptions = new Map<string, SessionInterruption>();
  readonly turnLedger?: CodexTurnLedger;
  private readonly server: CodexServer;
  private readonly agent?: CodexCanvasAgent;
  private readonly rules: () => string | null;
  private readonly now: () => number;
  private readonly pollMs: number;
  private readonly onAccountChanged: (() => void) | null;
  private readonly elsewhere: (threadId: string) => boolean;
  private readonly safetyOf: (threadId: string) => SafetyLevel | null | undefined;
  private readonly home: string;
  private readonly sessionTools?: SessionToolsOffer;
  /** The tools servers each work thread was offered, by thread id, until the server lets the thread go. */
  private readonly tools = new Map<string, StdioServer[]>();
  /** Threads with a thread/resume in flight: a thread/closed from before it does not end their offer. */
  private readonly resuming = new Set<string>();
  /** Only options() reads the default outside a project. Each thread owns its cwd-specific mode. */
  private own: ModeId | null = null;
  private readonly withoutAttachments = new WeakSet<RpcClient>();
  private readonly threads = new Map<string, ThreadRun>();
  private loaded = new Set<string>();
  /** Threads let go here that the server still holds until it unloads them. */
  private released = new Set<string>();
  private readonly modelReads = new WeakMap<RpcClient, Promise<ModelOption[]>>();
  private readonly models = new WeakMap<RpcClient, ModelOption[]>();
  private missing: boolean;
  private notStarted = false;
  /** A request went unanswered; cleared when the server answers again. */
  private noAnswer = false;
  private seq = 0;
  /** Notifications and server requests are handled one at a time, in arrival order. */
  private queue: Promise<void> = Promise.resolve();
  /** Set by stop(): the app server is not started again. */
  private stopping = false;

  private readonly onTaskUpdate: CodexEngineOptions['onTaskUpdate'];

  constructor(opts: CodexEngineOptions) {
    this.turnLedger = opts.turnLedger;
    this.onTaskUpdate = opts.onTaskUpdate;
    this.agent = opts.agent;
    this.rules = opts.rules ?? (() => null);
    this.now = opts.now ?? Date.now;
    this.pollMs = opts.pollMs ?? POLL_MS;
    this.onAccountChanged = opts.onAccountChanged ?? null;
    this.elsewhere = opts.elsewhere ?? (() => false);
    this.safetyOf = opts.safetyOf ?? (() => null);
    this.home = opts.home ?? os.homedir();
    this.sessionTools = opts.sessionTools;
    this.missing = opts.codexPath === null;
    this.server = new CodexServer({
      codexPath: opts.resolveCodexPath ?? opts.codexPath,
      spawn: opts.spawn ?? defaultSpawn,
      setup: (rpc) => this.setup(rpc),
      onExit: (rpc, reason) => this.enqueue(() => this.serverExited(rpc, reason)),
      ...(opts.handshakeMs ? { handshakeMs: opts.handshakeMs } : {}),
      ...(opts.env ? { env: opts.env } : {}),
      ...(opts.requestTimeoutMs ? { requestTimeoutMs: opts.requestTimeoutMs } : {}),
    });
  }

  /** The preset the owner's own Codex config stands for, once it has been read (null before). */
  get ownMode(): string | null {
    return this.own;
  }

  /** Why Codex cards cannot work fully right now (missing program, hung server, a request that
      went unanswered), or null. */
  get banner(): string | null {
    return this.missing ? MISSING_BANNER : this.notStarted ? NOT_STARTED_BANNER : this.noAnswer ? NO_ANSWER_BANNER : null;
  }

  // ── Engine ──────────────────────────────────────────────────────────────────────────────

  permissionState(id: string) { return this.threads.get(id)?.state; }

  async open(sessionId: string, emit: (u: ChatUpdate) => void): Promise<ChatState> {
    const known = this.threads.get(sessionId);
    if (known && (known.sendingAnswers.size || (known.rpc && !known.rpc.closed))) {
      known.emit = emit;
      if (known.state.owner === 'elsewhere' && !known.poll) {
        const rpc = await this.ensure();
        if (known.emit === emit && known.state.owner === 'elsewhere') this.startPoll(known, rpc);
      }
      return known.state;
    }
    if (known) this.forget(known);
    const rpc = await this.ensure();
    // Viewing never takes the thread's writer lock (the Codex app could not open it meanwhile, nor
    // for a minute after): it is read here, and resumed only by the first thing that writes.
    const [models, { thread }] = await Promise.all([
      this.loadModels(rpc),
      rpc.request<ThreadReadResponse>('thread/read', { threadId: sessionId, includeTurns: false }),
    ]);
    const owner = this.elsewhere(sessionId) ? 'elsewhere' : 'nobody';
    // The level saved for the thread, else Auto; main's restore of a saved mode moves it (a saved
    // Full access from before levels reads as Turbo, unless it is just the owner's Codex config).
    const project = this.agent?.projectFor?.(sessionId);
    const saved = this.safetyOf(sessionId);
    const ownMode = (await this.ownConfig(rpc, thread.cwd)).mode;
    const safety = saved === undefined || this.coordinator(thread.cwd, project) ? undefined : saved ?? 'auto';
    const run = this.track(thread, null, { owner, cwd: thread.cwd, models, model: this.pickModel(thread.model, models), mode: 'auto', safety, ownMode });
    // A level that was picked binds: its preset goes out with the first turn, over the thread's own.
    if (safety === 'strict' || safety === 'turbo') {
      run.state = { ...run.state, mode: (modeFor('codex', safety, null) ?? 'auto') as ModeId };
      run.modePicked = true;
      run.modeChanged = true;
    }
    run.lastUpdatedAt = thread.updatedAt;
    run.lastStatus = thread.status.type;
    run.more = true;
    try {
      const [page] = await Promise.all([
        this.readInitialHistory(run, rpc).then(() => this.takePage(run)),
        this.syncBrowserCapture(run, rpc),
      ]);
      if (this.threads.get(run.id) !== run) throw new Error('This Codex chat closed while opening');
      run.state = applyUpdate(run.state, { op: 'older', items: page, hasOlder: run.older.length > 0 || run.more });
      await this.restoreQueuedAnswers(run, rpc, page);
      if (this.threads.get(run.id) !== run) throw new Error('This Codex chat closed while opening');
      run.emit = emit;
      // History may already show a live turn before discovery identifies its writer.
      if (run.state.owner === 'elsewhere' || run.state.turn === 'running') this.startPoll(run, rpc);
      return run.state;
    } catch (err) {
      if (this.threads.get(run.id) === run && !run.rpc) this.forget(run);
      throw err;
    }
  }

  close(sessionId: string): void {
    const run = this.threads.get(sessionId);
    if (!run) return;
    run.emit = null;
    this.stopPoll(run);
    // A queued async reply can still be awaiting acknowledgement without a writer lock.
    if (run.sendingAnswers.size) return;
    // Keep a running thread going; an idle one is let go so other apps may open it.
    if (!run.rpc) this.threads.delete(sessionId);
    else if (!run.turnId && run.pending.size === 0) this.release(run);
  }

  async loadOlder(sessionId: string): Promise<void> {
    const run = this.run(sessionId);
    const rpc = run.rpc && !run.rpc.closed ? run.rpc : await this.ensure();
    if (run.older.length < PAGE && run.more) await this.readTurns(run, rpc, PAGE);
    const page = await this.takePage(run);
    this.apply(run, { op: 'older', items: page, hasOlder: run.older.length > 0 || run.more });
    await this.restoreQueuedAnswers(run, rpc, page);
  }

  /** Another writer may still have our answer queued when the owner reopens the chat. */
  private async restoreQueuedAnswers(run: ThreadRun, rpc: RpcClient, page: ChatItem[]): Promise<void> {
    if (!page.some(i => i.kind === 'question' && i.replyAsMessage) ||
        !run.state.items.some(i => i.kind === 'question' && i.replyAsMessage && i.status === 'pending')) return;
    let cursor: string | null = null;
    do {
      let queued: { data: QueuedSubmission[]; nextCursor: string | null };
      try {
        queued = await rpc.request('thread/queue/list', { threadId: run.id, cursor, limit: 50 });
      } catch (err) {
        if (!(err instanceof RpcError && err.code === -32601)) this.notice(run, 'warn', 'Could not check for queued question replies in Codex.');
        return;
      }
      if (this.threads.get(run.id) !== run) return;
      for (const entry of queued.data) {
        const id = entry.clientUserMessageId;
        if (run.state.items.some(i => i.id === id)) continue;
        for (const part of entry.input) {
          if (part.type !== 'text') continue;
          const reply = questionReply(part.text);
          if (reply.questionAnswers) this.apply(run, { op: 'upsert', item: {
            kind: 'user', id, at: this.now(), ...reply, queued: true, images: [],
          } });
        }
      }
      cursor = queued.nextCursor;
    } while (cursor);
  }

  async send(sessionId: string, text: string, images: ImageRef[], check?: string | import('../engine.ts').SendGuard): Promise<void> {
    const submission = typeof check === 'string' ? check : undefined;
    const guard = typeof check === 'function' ? check : undefined;
    this.refuseIfStopping();
    const run = this.run(sessionId);
    const rpc = await this.ensure();
    const clientUserMessageId = submission ?? `local-${randomUUID()}`;
    const input = [
      ...(text !== '' ? [{ type: 'text', text, text_elements: [] }] : []),
      ...images.map((i) => ({ type: 'image', url: i.dataUrl })),
    ];
    const user = { kind: 'user' as const, id: clientUserMessageId, at: this.now(), ...questionReply(text), images };
    if (run.state.owner === 'elsewhere' || !await this.attach(run, rpc)) {
      guard?.('elsewhere');
      if (submission) throw new Error('The replacement is open in another app.');
      try {
        await rpc.request('thread/queue/add', { threadId: run.id, input, clientUserMessageId });
      } catch (err) {
        if (err instanceof RpcError && err.code === -32601) throw new Error('This Codex version cannot queue messages. Close the chat in the other app and choose Move here.');
        throw err;
      }
      // History may already contain the consumed submission. Its clientId is also our item ID.
      if (!run.state.items.some(i => i.id === clientUserMessageId)) this.apply(run, { op: 'upsert', item: { ...user, queued: true } });
      return;
    }
    guard?.(run.turnId ? 'turn' : 'idle');
    // A question stays answerable until Codex accepts its reply.
    const showReply = () => {
      if (user.questionAnswers && !run.state.items.some(i => i.id === user.id)) this.apply(run, { op: 'upsert', item: user });
    };
    // A refused prompt must not remain in the transcript as a second owner message after Retry.
    const refused = (err: unknown) => this.apply(run, { op: 'upsert', item: {
      kind: 'notice', id: user.id, at: this.now(), level: 'error', text: `Not sent: ${err instanceof Error ? err.message : String(err)}`,
    } });
    if (submission && run.turnId) throw new Error('The replacement already has a running turn.');
    run.project?.beginMessage?.(text, !!run.turnId || !!run.starting);
    // Keep the optimistic steer with the same turn until the provider echoes its item.
    if (!user.questionAnswers) this.apply(run, { op: 'upsert', item: run.turnId ? { ...user, providerTurnId: run.turnId } : user });
    if (run.turnId) {
      try {
        await rpc.request('turn/steer', { threadId: run.id, input, expectedTurnId: run.turnId, clientUserMessageId });
        showReply();
        return;
      } catch (err) {
        if (guard && err instanceof RpcError && (err.code === -32601 || run.turnId === null)) {
          // An explicit rejection is safe to queue. A lost acknowledgement isn't.
          if (err.code === -32601) this.apply(run, { op: 'meta', patch: { steeringUnavailable: true } });
          this.apply(run, { op: 'upsert', item: { kind: 'notice', id: user.id, at: this.now(), level: 'info',
            text: 'Could not steer this turn. Check the message queue.' } });
          guard('unavailable');
          throw err;
        }
        // A guarded steer must never fall through into another turn on an ambiguous rejection.
        if (guard || run.turnId !== null) {
          refused(err);
          throw err;
        }
        // The turn ended meanwhile: start a new one below.
        if (!user.questionAnswers) this.apply(run, { op: 'upsert', item: user });
      }
    }
    this.apply(run, { op: 'meta', patch: { turn: 'running', plan: [] } });
    const preset = !run.project && run.modeChanged && isMode(run.state.mode) ? PRESETS[run.state.mode] : null;
    // Set before the request: Codex reports the settings it applied as soon as it has them.
    run.sentPreset = preset && run.state.safety !== 'strict' && !run.project ? run.state.mode as ModeId : null;
    // Snapshot before the RPC. A pick while turn/start is in flight belongs to the next turn.
    run.turnUnder = { mode: run.state.mode, safety: run.state.safety };
    run.starting = true;
    try {
      const { turn } = await rpc.request<TurnStartResponse>('turn/start', {
        threadId: run.id, input, model: run.state.model, clientUserMessageId,
        ...(run.effort ? { effort: run.effort } : {}),
        // Strict goes out with every turn, so nothing a thread kept from before can loosen it.
        ...(run.state.safety === 'strict' ? this.strictTurn(run)
          : preset ? { approvalPolicy: preset.approvalPolicy, sandboxPolicy: preset.sandboxPolicy } : {}),
        ...(run.project ? { environments: [], sandboxPolicy: PRESETS['read-only'].sandboxPolicy } : {}),
      });
      showReply();
      const under = run.turnUnder;
      run.modeChanged = !!under && (under.mode !== run.state.mode || under.safety !== run.state.safety);
      if (!run.modeChanged && run.state.modeNext) this.apply(run, { op: 'meta', patch: { modeNext: null } });
      if (turn.id !== run.lastTurnId && turn.status === 'inProgress' && (!run.turnId || run.turnId === turn.id)) {
        run.turnId = turn.id;
        // A coordination note can arrive before the first userMessage echo.
        if (submissionKey(text) && run.state.items.some(i => i.id === user.id && i.kind === 'user' && !i.providerTurnId)) {
          this.apply(run, { op: 'upsert', item: { ...user, providerTurnId: turn.id } });
        }
        this.turnLedger?.started(run.id, turn.id, rpc.pid, this.now());
        if (run.modeChanged && !run.state.modeNext) this.pickedMidTurn(run);
      } else if (turn.status !== 'inProgress' && turn.id !== run.lastTurnId) {
        this.turnEnded(run, turn);
      }
    } catch (err) {
      run.sentPreset = null;
      this.apply(run, { op: 'meta', patch: { turn: 'idle' } });
      refused(err);
      throw err;
    } finally {
      run.starting = false;
    }
  }

  async interrupt(sessionId: string): Promise<void> {
    const run = this.run(sessionId);
    // An ask of the app's own waits on no request of Codex's: Stop denies it at once.
    for (const [itemId, p] of run.pending) if (p.local) this.expire(run, itemId, p);
    if (!run.turnId || !run.rpc || run.rpc.closed) return;
    const turnId = run.turnId;
    run.manualStopId = turnId;
    this.turnLedger?.stopRequested(run.id, turnId, true);
    try {
      await run.rpc.request('turn/interrupt', { threadId: run.id, turnId });
    } catch (err) {
      if (err instanceof RpcError && run.manualStopId === turnId) {
        delete run.manualStopId;
        this.turnLedger?.stopRequested(run.id, turnId, false);
      }
      throw err;
    }
  }

  async answerApproval(sessionId: string, approvalId: string, answer: ApprovalAnswer): Promise<void> {
    const run = this.run(sessionId);
    const pending = run.pending.get(approvalId);
    if (!pending?.decisions) throw new Error('This approval is no longer waiting');
    const decision = answer === 'allow' ? 'accept' : answer === 'allowAlways' ? pending.decisions.always : pending.decisions.deny;
    if (decision === null) throw new Error('"Always allow" is not offered for this request');
    run.pending.delete(approvalId);
    pending.reply({ decision });
    this.patch(run, approvalId, { status: answer === 'allow' ? 'allowed' : answer === 'allowAlways' ? 'allowedAlways' : 'denied' });
    if (pending.toolItemId) this.patch(run, pending.toolItemId, { status: answer === 'deny' ? 'denied' : 'running' }, 'waiting');
  }

  /** An approval card for something one of the app's own tools gates (ChatEngine.askOwner). It
      waits with the server's requests and is answered through answerApproval, but answers no
      request: it only settles this promise. Denied when the turn is stopped or ends, the thread
      is let go, the server ends or the engine stops. "Always allow" is the asker's to remember. */
  askOwner(sessionId: string, ask: OwnerAsk): Promise<ApprovalAnswer> {
    return new Promise((resolve) => {
      this.enqueue(() => {
        const run = this.threads.get(sessionId);
        const rpc = run?.rpc;
        if (!run || !rpc || rpc.closed || this.stopping || ask.signal?.aborted) {
          ask.onDismiss?.();
          resolve('deny');
          return;
        }
        const itemId = `approval-${++this.seq}`;
        const withdraw = () => {
          const pending = run.pending.get(itemId);
          if (pending) this.expire(run, itemId, pending);
        };
        ask.signal?.addEventListener('abort', withdraw, { once: true });
        run.pending.set(itemId, {
          kind: 'approval', local: true, onDismiss: ask.onDismiss, rpc, rpcId: `owner-${itemId}`, toolItemId: null, cancelOnExpiry: true,
          decisions: { always: ask.alwaysLabel === null ? null : 'acceptForSession', deny: 'decline', alwaysLabel: ask.alwaysLabel },
          reply: (result) => {
            ask.signal?.removeEventListener('abort', withdraw);
            const decision = (result as { decision?: unknown }).decision;
            resolve(decision === 'accept' ? 'allow' : decision === 'acceptForSession' ? 'allowAlways' : 'deny');
          },
        });
        this.apply(run, { op: 'upsert', item: {
          kind: 'approval', id: itemId, at: this.now(), toolItemId: null, info: { kind: 'other', cwd: run.state.cwd, ...ask.info },
          title: ask.title, detail: ask.detail, alwaysLabel: ask.alwaysLabel, status: 'pending',
        } });
      });
    });
  }

  async answerQuestion(sessionId: string, questionId: string, answers: Record<string, string>): Promise<void> {
    const run = this.run(sessionId);
    const item = run.state.items.find(i => i.id === questionId);
    if (item?.kind === 'question' && item.replyAsMessage) {
      const rows = Object.entries(answers).map(([id, answer]) => {
        const q = item.questions.find(q => q.id === id);
        if (!q || item.status !== 'pending' || Object.hasOwn(item.answers ?? {}, id) || run.sendingAnswers.has(id))
          throw new Error('This question is no longer waiting');
        if (!answer.trim()) throw new Error('Choose or type an answer');
        return { questionItemId: id, question: q.text, answer };
      });
      if (!rows.length) throw new Error('Choose or type an answer');
      for (const row of rows) run.sendingAnswers.add(row.questionItemId);
      // Two answers can arrive between turns. Let the first start its turn before steering the next.
      const deliver = async () => {
        const current = run.state.items.find(i => i.id === questionId);
        if (this.threads.get(run.id) !== run || current?.kind !== 'question' || current.status !== 'pending' ||
            rows.some(row => Object.hasOwn(current.answers ?? {}, row.questionItemId)))
          throw new Error('This question is no longer waiting');
        const reply = `<send_user_message_question_reply>\n${JSON.stringify(rows)}\n</send_user_message_question_reply>`;
        await this.send(sessionId, reply, []);
      };
      const sending = (run.answerDelivery ?? Promise.resolve()).then(deliver, deliver);
      run.answerDelivery = sending;
      try { await sending; } finally {
        if (run.answerDelivery === sending) delete run.answerDelivery;
        for (const row of rows) run.sendingAnswers.delete(row.questionItemId);
        if (!run.emit && !run.sendingAnswers.size && this.threads.get(run.id) === run) this.close(run.id);
      }
      return;
    }
    const pending = run.pending.get(questionId);
    if (pending?.kind !== 'question') throw new Error('This question is no longer waiting');
    if (item?.kind !== 'question' || !completeQuestionAnswers(item.questions, answers)) throw new Error('Answer every question in this request');
    run.pending.delete(questionId);
    const reply: ToolRequestUserInputResponse = {
      answers: Object.fromEntries(Object.entries(answers).map(([id, value]) => [id, { answers: [value] }])),
    };
    pending.reply(reply);
    // A secret answer goes to Codex only: the thread keeps an empty string in its place.
    const secret = new Set(item?.kind === 'question' ? item.questions.filter((q) => q.isSecret).map((q) => q.id) : []);
    const kept = Object.fromEntries(Object.entries(answers).map(([id, value]) => [id, secret.has(id) ? '' : value]));
    this.patch(run, questionId, { status: 'answered', answers: kept });
  }

  /** Kept here and sent with the next turn/start, which resumes the thread first: picking takes
      no writer lock by itself (main also re-applies saved picks each time a chat opens). A chat
      another app holds records the pick too, for when it is moved here. */
  async setModel(sessionId: string, model: string): Promise<void> {
    const run = this.run(sessionId);
    if (run.state.models.length > 0 && !run.state.models.some((m) => m.id === model)) throw new Error(`Unknown Codex model: ${model}`);
    run.modelChosen = true;
    this.apply(run, { op: 'meta', patch: { model } });
  }

  async setModelProfile(sessionId: string, model: string, effort: string): Promise<void> {
    const run = this.run(sessionId);
    if (run.state.model === model && run.effort === effort) return;
    // A pick made while a turn runs goes out with the next turn/start; the running turn keeps its own.
    run.modelChosen = true;
    run.effort = effort;
    this.apply(run, profileUpdate(run.state, model, effort));
  }

  async setMode(sessionId: string, mode: string, source?: 'permissions'): Promise<void> {
    const run = this.run(sessionId);
    if (!isMode(mode)) throw new Error(`Unknown Codex permission preset: ${mode}`);
    run.modePicked = true;
    run.modeChanged = true; // sent with the next turn/start
    // The level follows a mode that does not fit it (Full access is Turbo, unless it is simply
    // the owner's Codex config).
    const level = run.state.safety;
    const before = run.state.mode;
    const next = level === undefined ? undefined : levelForMode('codex', source === 'permissions' ? 'auto' : level, mode, run.state.ownMode);
    this.apply(run, { op: 'meta', patch: { mode, ...(next !== undefined && next !== level ? { safety: next } : {}) } });
    // A saved pick put back as it was (main's restore) changes nothing a turn could be told of.
    if (before !== mode || next !== level) this.pickedMidTurn(run);
  }

  /** Moves the thread to a level, and to a preset that fits it; both go out with the next turn. */
  async setSafety(sessionId: string, level: SafetyLevel): Promise<void> {
    const run = this.run(sessionId);
    const mode = (modeFor('codex', level, run.state.mode) ?? 'auto') as ModeId;
    if (run.state.safety === level && run.state.mode === mode && run.modePicked) return;
    run.modePicked = true;
    run.modeChanged = true;
    this.apply(run, { op: 'meta', patch: { safety: level, mode } });
    if (this.pickedMidTurn(run)) return;
    if (level === 'strict' && run.rpc && !run.rpc.closed && !run.strictReady) {
      this.notice(run, 'info', 'Strict: Codex now asks before each command, and its sandbox keeps writes in this folder with no network. Reads of keys and .env files are blocked from the next time this chat is opened.');
    }
  }

  /** A pick made while a turn runs. Codex takes approval policy and sandbox per turn and has no
      way to change a turn that is running (codex-cli 0.154.0: a turn/start sent meanwhile steers
      the turn and changes the thread's settings, yet the turn keeps asking as before). So the
      pick goes out with the next turn, the chat says so, and for Full access Agent canvas allows
      what the running turn asks for meanwhile. A prompt already waiting stays the owner's.
      Answers whether it said so. */
  private pickedMidTurn(run: ThreadRun): boolean {
    if (run.turnId === null || !run.rpc || run.rpc.closed) return false;
    const under = run.turnUnder;
    if (under && under.mode === run.state.mode && under.safety === run.state.safety) {
      // Back to what the turn runs under: nothing waits any more.
      run.modeChanged = false;
      if (run.state.modeNext) this.apply(run, { op: 'meta', patch: { modeNext: null } });
      return false;
    }
    const allowing = run.state.mode === 'full-access' && run.state.safety === 'turbo';
    const was = run.state.modeNext;
    this.apply(run, { op: 'meta', patch: { modeNext: { allowing } } });
    const picked = permissionsLabel(run.state.mode, run.state.safety);
    const running = under ? permissionsLabel(under.mode, under.safety) : null;
    if (allowing) {
      if (!was?.allowing) this.notice(run, 'info', `${picked}: Codex sets permissions per turn, so it takes this up with the next turn. Until this turn ends, Agent canvas allows new routine actions. A prompt that is already waiting is still yours to answer.`);
    } else {
      this.notice(run, 'info', `${picked} starts with the next turn: Codex cannot change the permissions of a turn that is running. ${running ? `This turn finishes with ${running}` : 'This turn finishes as it started'}; press Stop to end it now.`);
    }
    return true;
  }

  /** Whether an approval Codex asks for is allowed for the owner without a prompt: only while
      the owner's Full access pick waits for the next turn (pickedMidTurn). */
  private allowsMeanwhile(threadId: string, rpc: RpcClient): boolean {
    const run = this.threads.get(threadId);
    return !!run && run.rpc === rpc && run.turnId !== null && run.state.modeNext?.allowing === true && run.state.mode === 'full-access';
  }

  /** The turn is over (or its server is gone): no pick waits on it any more. */
  private turnGone(run: ThreadRun): void {
    run.turnUnder = null;
    run.sentPreset = null;
    if (run.state.modeNext) this.apply(run, { op: 'meta', patch: { modeNext: null } });
  }

  /** Codex reports the settings a thread runs under whenever they change. After a turn started
      with a preset they must be that preset's: if Codex kept something else (a managed
      requirement, another program), the menu follows what is true and the chat says why. */
  private settingsReported(run: ThreadRun, settings: { approvalPolicy?: unknown; sandboxPolicy?: SandboxPolicy | null } | undefined): void {
    if (run.project && settings?.approvalPolicy !== undefined && !permitsMcpPrompt(settings.approvalPolicy)) run.projectPrompts = false;
    const sent = run.sentPreset;
    if (!sent || !settings?.sandboxPolicy || run.state.mode !== sent) return;
    const actual = modeOf(settings.sandboxPolicy);
    const asks = settings.approvalPolicy !== 'never';
    if (actual === sent && (sent !== 'full-access' || !asks)) return;
    run.sentPreset = null;
    const level = run.state.safety;
    const next = level === undefined ? undefined : levelForMode('codex', 'auto', actual, run.state.ownMode);
    const picked = permissionsLabel(sent, level);
    this.apply(run, { op: 'meta', patch: { mode: actual, ...(next !== undefined && next !== level ? { safety: next } : {}) } });
    run.turnUnder = { mode: actual, safety: next };
    this.notice(run, 'error', `${picked} was not applied: Codex is running this chat with ${permissionsLabel(actual, next)}${actual === sent ? ' and still asks before commands' : ''}. The Permissions menu shows what it runs under.`);
  }

  /** What a Strict turn is started with: the approval policy, and the permissions profile where
      the thread has it defined, else the plain sandbox preset (writes and network confined). */
  private strictTurn(run: ThreadRun): Record<string, unknown> {
    const readOnly = run.state.mode === 'read-only';
    return run.strictReady
      ? { approvalPolicy: 'untrusted', permissions: readOnly ? CODEX_STRICT_READ_PROFILE : CODEX_STRICT_PROFILE }
      : { approvalPolicy: 'untrusted', sandboxPolicy: PRESETS[readOnly ? 'read-only' : 'auto'].sandboxPolicy };
  }

  /** Bind the owner's pick on reconnect too. A resumed thread may still have its old sandbox. */
  private resumePermissions(run: ThreadRun) {
    if (run.project) return {};
    if (run.state.safety === 'strict') return codexStrictStart(this.home, run.state.mode === 'read-only');
    if (!run.modePicked || !isMode(run.state.mode) || run.state.safety === undefined) return {};
    const { approvalPolicy, sandbox } = PRESETS[run.state.mode];
    return { approvalPolicy, sandbox };
  }

  /** The app's own coordinators (the canvas agent, a project orchestrator) have no level. */
  private coordinator(cwd: string, project: ProjectProfile | undefined): boolean {
    return !!project || (!!this.agent && (cwd === this.agent.cwd || cwd === this.agent.loginCwd));
  }

  /** thread/start or thread/resume params with the thread's tools servers added to their `config`
      (a per-thread `mcp_servers.<name>` each: Codex starts those stdio servers for the thread). */
  private withTools<T extends object>(params: T, tools: readonly StdioServer[]): T {
    if (tools.length === 0) return params;
    const config: Record<string, unknown> = { ...(params as { config?: Record<string, unknown> }).config };
    for (const t of tools) config[`mcp_servers.${t.name}`] = { command: t.command, args: t.args, env: t.env, startup_timeout_sec: 20, tool_timeout_sec: 300 };
    return { ...params, config };
  }

  /** thread/resume for a chat. A work thread goes with its tools servers: the offer it already has
      (a thread the server still holds keeps the servers it started), else a new one, which is
      released again when the resume fails. Coordinators never get work servers. Codex freezes
      dynamic tool schemas on thread/start, so a restored coordinator also receives the scoped
      background subset over the same Canvas socket transport as ACP. */
  private async resume<T extends { threadId: string }>(run: ThreadRun, rpc: RpcClient, params: T): Promise<ThreadResumeResponse> {
    const had = this.tools.has(run.id);
    let tools = this.tools.get(run.id) ?? [];
    if (!had) {
      if (!this.coordinator(run.state.cwd, run.project)) {
        tools = this.sessionTools?.stdio({ provider: 'codex', id: () => run.id, cwd: run.state.cwd }) ?? [];
      } else if (this.agent?.api.background) {
        const names = new Set(backgroundDefinitions(false, !!run.project).map(t => t.name));
        if (run.project) names.add('find_project_assets');
        const subset = (run.project?.tools ?? CODEX_AGENT_TOOLS).filter(t => t.safe && names.has(t.name));
        // A fresh config key cannot inherit a configured server's executable, args or env.
        if (subset.length) {
          const api = withCanvasThread(this.agent.api, () => 'codex:' + run.id);
          tools = [{ ...canvasToolsStdio(subset, api), name: 'canvas_' + randomUUID().slice(0, 8) }];
        }
      }
      if (tools.length > 0) this.tools.set(run.id, tools);
    }
    this.resuming.add(run.id);
    try {
      const offered = this.withTools(run.modelChosen ? { ...params, model: run.state.model } : params, tools);
      const rules = this.rules();
      const append = rules !== null && (offered as { developerInstructions?: string }).developerInstructions == null;
      const config = run.project || append ? await this.ownConfig(rpc, run.state.cwd, true) : null;
      const scoped = run.project && config ? this.projectParams(offered, config) : offered;
      const resumed = await rpc.request<ThreadResumeResponse>('thread/resume', withRulesParams(scoped, rules, config?.developerInstructions));
      if (run.project) run.projectPrompts = permitsMcpPrompt(resumed.approvalPolicy) &&
        (config?.policy == null || permitsMcpPrompt(config.policy));
      if (config && run.state.safety !== undefined && run.state.ownMode !== config.mode) {
        this.apply(run, { op: 'meta', patch: { ownMode: config.mode } });
      }
      return resumed;
    } catch (err) {
      if (!had) this.releaseTools(run.id);
      throw err;
    } finally {
      this.resuming.delete(run.id);
    }
  }

  /** The server no longer holds the thread (or is gone): its tools servers have ended with it. */
  private releaseTools(threadId: string): void {
    for (const t of this.tools.get(threadId) ?? []) t.release();
    this.tools.delete(threadId);
  }

  async moveHere(sessionId: string): Promise<boolean> {
    this.refuseIfStopping();
    const run = this.run(sessionId);
    if (run.rpc && !run.rpc.closed) return true;
    const rpc = await this.ensure();
    const models = await this.loadModels(rpc);
    let resumed: ThreadResumeResponse;
    try {
      resumed = await this.resume(run, rpc, { threadId: sessionId, excludeTurns: true, ...codexAgentOptions(this.agent, run.state.cwd, false, run.project), ...this.resumePermissions(run) });
    } catch (err) {
      if (isWriterError(err)) return false;
      throw err;
    }
    run.strictReady = run.state.safety === 'strict';
    this.stopPoll(run);
    this.claim(run, rpc);
    // History from the server that now holds it, replacing the read-only copy.
    run.older = [];
    run.cursor = null;
    run.more = true;
    run.reads = 'turns';
    let page: ChatItem[];
    try {
      await this.readTurns(run, rpc, PAGE);
      page = await this.takePage(run);
    } catch (err) {
      // Resumed but not shown: let the thread go again rather than hold its lock unseen.
      this.unclaim(run, rpc);
      if (run.emit && run.state.owner === 'elsewhere') this.startPoll(run, rpc);
      throw err;
    }
    run.seen.clear();
    // The owner's picks (made, or restored, while another app held it) stay and go out with the
    // next turn. Otherwise the thread's own model and sandbox show, which its turns run under
    // without a preset.
    run.modeChanged = run.modePicked;
    const state: ChatState = {
      ...run.state, owner: 'here', banner: this.banner, items: page, hasOlder: run.older.length > 0 || run.more,
      turn: 'idle', models,
      model: run.modelChosen ? run.state.model : this.pickModel(resumed.model, models),
      mode: run.modePicked || run.state.safety === 'strict' ? run.state.mode : modeOf(resumed.sandbox),
    };
    this.apply(run, { op: 'reset', state });
    await this.restoreQueuedAnswers(run, rpc, page);
    return true;
  }

  async rename(id: string, title: string): Promise<void> {
    const rpc = await this.ensure();
    await rpc.request('thread/name/set', { threadId: id, name: title });
    const run = this.threads.get(id);
    if (run) this.apply(run, { op: 'meta', patch: { title } });
  }

  /** Provider history, never the optimistic local echo. Only the first turn in our new thread
      can carry this operation's client message id. Reading this does not take a writer lock. */
  async acceptedSubmission(threadId: string, submission: string): Promise<boolean> {
    const rpc = await this.ensure();
    const page = await rpc.request<ThreadTurnsListResponse>('thread/turns/list', {
      threadId, limit: 1, sortDirection: 'asc', itemsView: 'full',
    });
    return page.data[0]?.items.some(i => i.type === 'userMessage' && i.clientId === submission) ?? false;
  }

  async start(req: NewSessionRequest, options: StartOptions = {}): Promise<string> {
    this.refuseIfStopping();
    if (req.mode !== null && !isMode(req.mode)) throw new Error(`Unknown Codex permission preset: ${req.mode}`);
    const rpc = await this.ensure();
    const rules = this.rules();
    const [models, config] = await Promise.all([
      this.loadModels(rpc),
      this.ownConfig(rpc, req.cwd, !!options.project || (rules !== null && !this.coordinator(req.cwd, options.project))),
    ]);
    const own = config.mode ?? 'auto';
    const model = req.model ?? this.pickModel(config.model, models);
    // A legacy unqualified start may inherit config. Canvas sends a safety level.
    const safety = this.coordinator(req.cwd, options.project) ? undefined : req.safety ?? levelOfMode('codex', req.mode, own);
    const mode = (safety === undefined ? req.mode ?? own
      : modeFor('codex', safety, req.mode ?? own, req.safety === undefined ? own : null) ?? own) as ModeId;
    const strict = safety === 'strict' ? codexStrictStart(this.home, mode === 'read-only') : null;
    // Always send explicit presets, including Auto when the configured sandbox matches.
    const inherit = mode === config.mode && !req.mode && !req.safety && !options.takeover;
    const preset = strict ?? (options.project || inherit ? {} : { approvalPolicy: PRESETS[mode].approvalPolicy, sandbox: PRESETS[mode].sandbox });
    // The thread's id is not known before thread/start answers: the offer asks for it when it is used.
    let threadId: string | null = null;
    const tools = this.coordinator(req.cwd, options.project) ? [] : this.sessionTools?.stdio({ provider: 'codex', id: () => threadId, cwd: req.cwd }) ?? [];
    const release = (): void => { for (const t of tools) t.release(); };
    const offered = this.withTools({ cwd: req.cwd, model, ...preset, ...codexAgentOptions(this.agent, req.cwd, true, options.project) }, tools);
    const scoped = options.project ? this.projectParams(offered, config) : offered;
    if (options.takeover) {
      try { await options.takeover.allocating(true); } catch (err) { release(); throw err; }
    }
    const started = await rpc.request<ThreadStartResponse>('thread/start', withRulesParams(scoped, rules, config.developerInstructions))
      .catch(async (err: unknown) => {
        release();
        if (err instanceof RpcError) await options.takeover?.allocating(false);
        throw err;
      });
    const run = this.track(started.thread, rpc, { owner: 'here', cwd: started.cwd, models, model, mode: inherit ? modeOf(started.sandbox) : mode, safety, ownMode: config.mode });
    threadId = run.id;
    options.onAllocated?.('codex:' + run.id);
    if (tools.length > 0) this.tools.set(run.id, tools);
    run.strictReady = strict !== null;
    // A level the owner picked binds every later turn too, also after a resume.
    if (safety !== undefined && !inherit) run.modePicked = true;
    if (safety === 'auto' && run.modePicked) run.modeChanged = true;
    run.project = options.project;
    if (run.project) run.projectPrompts = permitsMcpPrompt(started.approvalPolicy) &&
      (config.policy == null || permitsMcpPrompt(config.policy));
    run.project?.bind?.('codex:' + threadId);
    try {
      if (options.takeover) {
        await options.takeover.allocated(run.id);
        const applied = started.sandbox;
        const matches = mode === 'full-access' ? applied?.type === 'dangerFullAccess'
          : applied?.type === (mode === 'read-only' ? 'readOnly' : 'workspaceWrite') && applied.networkAccess === false;
        if (started.cwd !== req.cwd || !safety || !matches ||
            started.approvalPolicy !== (strict?.approvalPolicy ?? PRESETS[mode].approvalPolicy)) {
          throw new Error('Codex could not start in the approved checkout and permission mode.');
        }
        run.modePicked = run.modeChanged = true;
      }
      if (options.title) await this.rename(run.id, options.title);
      run.more = false;
      run.effort = req.effort;
      this.apply(run, { op: 'meta', patch: { effort: req.effort } });
      await options.takeover?.beforeSend(run.id);
    } catch (err) {
      if (options.takeover && !run.emit) this.release(run);
      throw err;
    }
    try {
      await this.send(run.id, req.text, req.images, options.takeover?.submission);
    } catch (err) {
      // An explicit RPC rejection is definitive. A transport timeout or disconnect is not.
      if (options.takeover && err instanceof RpcError) await options.takeover.rejected();
      throw err;
    }
    return run.id;
  }

  /** model/list's models (listed once) and the three presets, with the owner's Codex config's
      model (when listed) and matching preset chosen. */
  async options(_agent?: string, refreshModels = false): Promise<ProviderOptions> {
    const rpc = await this.ensure();
    const [models, config] = await Promise.all([this.loadModels(rpc, refreshModels), this.ownConfig(rpc, null)]);
    this.own = config.mode;
    const model = this.pickModel(config.model, models);
    const efforts = models.find((m) => m.id === model)?.efforts ?? [];
    const effort = config.effort !== null && efforts.includes(config.effort) ? config.effort : null;
    return { models, model, effort, modes: MODES, mode: config.mode ?? 'auto' };
  }

  /** History and menus can open without config. A request replacing developer instructions
      or disabling configured servers must know what it would replace. */
  private async ownConfig(rpc: RpcClient, cwd: string | null, required = false): Promise<{ policy?: AskForApproval | null; mcpServers: string[]; mode: ModeId | null; model: string | null; effort: string | null; developerInstructions: string | null }> {
    try {
      const { config } = await rpc.request<ConfigReadResponse>('config/read', { cwd });
      const effort = (config as { model_reasoning_effort?: unknown }).model_reasoning_effort;
      const dev = (config as { developer_instructions?: unknown }).developer_instructions;
      return { policy: config.approval_policy, mode: configMode(config), model: typeof config.model === 'string' ? config.model : null, effort: typeof effort === 'string' ? effort : null,
        mcpServers: Object.keys(config.mcp_servers ?? {}), developerInstructions: typeof dev === 'string' ? dev : null };
    } catch (err) {
      if (required) throw new Error('Could not read Codex configuration. Check your settings and try again.', { cause: err });
      return { mode: null, model: null, effort: null, developerInstructions: null, mcpServers: [] };
    }
  }

  // A project orchestrator's app mode is not a Codex sandbox preset. In
  // particular it must not manufacture "never" when Codex permits prompts.
  // Keep configured restrictions, including granular policies, on resume.
  private projectParams<T extends object>(params: T, config: { mcpServers: string[]; policy?: AskForApproval | null }) {
    const disabled = Object.fromEntries(config.mcpServers.map(id => [`mcp_servers.${id}.enabled`, false]));
    return { ...params, sandbox: 'read-only', ...(config.policy != null && { approvalPolicy: config.policy }),
      config: { ...(params as { config?: object }).config, ...disabled } };
  }

  lost(sessionId: string): void {
    const run = this.threads.get(sessionId);
    if (!run) return;
    const rpc = run.rpc;
    if (rpc) {
      // Stop this app's turn, then let go; the other program's process is never touched.
      const turnId = run.turnId;
      this.settleOpen(run);
      run.turnId = null;
      run.rpc = null;
      this.released.add(run.id);
      if (!rpc.closed) {
        const interrupted = turnId ? rpc.request('turn/interrupt', { threadId: run.id, turnId }).catch(() => {}) : Promise.resolve();
        void interrupted.then(() => rpc.request('thread/unsubscribe', { threadId: run.id })).then(() => this.refreshLoaded(rpc), () => {});
      }
    }
    this.apply(run, { op: 'meta', patch: { owner: 'elsewhere', turn: 'idle', banner: this.banner } });
    if (!run.emit) {
      if (!run.sendingAnswers.size) this.forget(run);
      return;
    }
    // Followed read-only, as any chat another program writes.
    void this.ensure().then((r) => { if (this.threads.get(run.id) === run && run.state.owner === 'elsewhere') this.startPoll(run, r); }, () => {});
  }

  owned(): Set<string> {
    return new Set(this.loaded);
  }

  releasing(): Set<string> {
    return new Set([...this.released].filter((id) => this.loaded.has(id)));
  }

  busy(): BusySession[] {
    return [...this.threads.values()].flatMap((run): BusySession[] => {
      const pending = [...run.pending.values()];
      if (pending.some((p) => p.kind === 'approval')) return [{ sessionId: run.id, reason: 'approval' }];
      if (pending.length > 0) return [{ sessionId: run.id, reason: 'question' }];
      return run.turnId || run.starting ? [{ sessionId: run.id, reason: 'turn' }] : [];
    });
  }

  usageAllowedAt: number | null = null;

  /** Signs this Codex home out (account/logout). Refused while a turn, approval or question is live. */
  async logout(): Promise<void> {
    if (this.busy().length) throw new Error('Wait for Codex’s current turns to finish, then sign out.');
    const rpc = await this.ensure();
    await rpc.request<LogoutAccountResponse>('account/logout', undefined);
    this.usageAllowedAt = null;
  }

  private accountRead: Promise<ProviderAccount> | null = null;

  account(): Promise<ProviderAccount> {
    this.accountRead ??= this.readAccount().finally(() => { this.accountRead = null; });
    return this.accountRead;
  }

  private async readAccount(): Promise<ProviderAccount> {
    const none: ProviderAccount = { provider: 'codex', signedIn: false, email: null, plan: null, windows: [], note: MISSING_BANNER };
    if (this.stopping) return { ...none, unavailable: true, note: QUITTING };
    let rpc: RpcClient;
    try {
      rpc = await this.ensure();
    } catch (err) {
      return { ...none, unavailable: true, note: err instanceof CodexMissingError ? MISSING_BANNER : err instanceof CodexStartError ? NOT_STARTED_BANNER : 'Codex did not start' };
    }
    const read = () => rpc.request<GetAccountResponse>('account/read', { refreshToken: false });
    let identity: GetAccountResponse;
    try {
      identity = await read();
    } catch {
      return { ...none, unavailable: true, note: 'Codex could not read this login.' };
    }
    const account = identity.account;
    if (account?.type !== 'chatgpt') this.usageAllowedAt = null;
    if (account === undefined) return { ...none, unavailable: true, note: 'Codex could not verify this login.' };
    if (!account) return { ...none, note: 'Not signed in. Run `codex login` in a terminal.' };
    const out: ProviderAccount = {
      ...none, signedIn: true, note: null, subscription: account.type === 'chatgpt',
      email: account.type === 'chatgpt' ? account.email : null,
      ...(account.type === 'chatgpt' && identity.userId && { userId: identity.userId }),
      ...(account.type === 'chatgpt' && account.workspaceName && { organization: account.workspaceName }),
      plan: account.type === 'chatgpt' ? account.planType : account.type === 'apiKey' ? 'API key' : account.type === 'amazonBedrock' ? 'Amazon Bedrock' : account.type === 'gcp' ? 'Google Cloud' : null,
    };
    if (account.type !== 'chatgpt') return out;
    try {
      const requestedAt = this.now();
      const { rateLimits, rateLimitsByLimitId, rateLimitResetCredits, ordinaryUsageAllowed } = await rpc.request<GetAccountRateLimitsResponse>(
        'account/rateLimits/read', { excludeResetCreditDetails: true }, { timeoutMs: 4_000 },
      );
      const current = await read();
      if (current.userId !== identity.userId || current.account?.type !== account.type ||
        (current.account?.type === 'chatgpt' && account.type === 'chatgpt' &&
          (current.account.email !== account.email || current.account.workspaceName !== account.workspaceName || current.account.planType !== account.planType))) {
        this.usageAllowedAt = null;
        return { ...none, unavailable: true, note: 'The Codex login changed. Refresh to read its usage.' };
      }
      if (rateLimits.planType && rateLimits.planType !== 'unknown' && account.planType !== 'unknown' && rateLimits.planType !== account.planType) {
        this.usageAllowedAt = null;
        return { ...out, note: 'Codex reported a different plan for these limits. Refresh to check again.' };
      }
      this.usageAllowedAt = ordinaryUsageAllowed === true ? requestedAt : null;
      if (rateLimitResetCredits?.availableCount != null) {
        const count = Number(rateLimitResetCredits.availableCount);
        if (Number.isSafeInteger(count) && count >= 0) out.availableResets = count;
      }
      const window = (w: RateLimitWindow): UsageWindow =>
        ({ label: windowLabel(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt === null ? null : w.resetsAt * 1000 });
      out.windows = [rateLimits.primary, rateLimits.secondary].filter((w): w is RateLimitWindow => w !== null).map(window);
      for (const [id, bucket] of Object.entries(rateLimitsByLimitId ?? {})) {
        if (!bucket || id === (rateLimits.limitId ?? 'codex') || bucket.limitId === (rateLimits.limitId ?? 'codex')) continue;
        for (const w of [bucket.primary, bucket.secondary]) {
          if (w) out.windows.push({ ...window(w), label: `${bucket.limitName || id} · ${windowLabel(w.windowDurationMins)}` });
        }
      }
      const credits = rateLimits.credits;
      if (credits?.hasCredits) out.note = `Codex usage credits: ${credits.unlimited ? 'unlimited' : credits.balance ?? 'available'}`;
    } catch {
      // Keep the verified login while its quota read backs off.
      out.quotaReadFailed = true;
    }
    return out;
  }

  /** Quit: nothing new starts from now on (send, start and moveHere reject, and the server is
      not spawned again); the app server, and one still starting, is stopped and waited for. What
      it ran is over afterwards, so busy() and owned() are empty. */
  async stop(): Promise<void> {
    this.stopping = true;
    for (const run of this.threads.values()) this.stopPoll(run);
    await this.server.stop();
    for (const run of this.threads.values()) {
      if (run.turnId && run.turnId !== run.manualStopId) {
        this.interrupted(run, { kind: 'killed', reason: 'The app closed its Codex worker before the turn finished.', at: this.now(), resetsAt: null });
      }
      this.settleOpen(run);
      run.rpc = null;
      run.turnId = null;
      if (run.state.turn !== 'idle') this.apply(run, { op: 'meta', patch: { turn: 'idle' } });
    }
    for (const id of [...this.tools.keys()]) this.releaseTools(id);
    this.loaded.clear();
    this.released.clear();
  }

  private refuseIfStopping(): void {
    if (this.stopping) throw new Error(QUITTING);
  }

  // ── Server, models, history ─────────────────────────────────────────────────────────────

  private async ensure(): Promise<RpcClient> {
    this.refuseIfStopping();
    let rpc: RpcClient;
    try {
      rpc = await this.server.client();
    } catch (err) {
      if (err instanceof CodexMissingError) this.missing = true;
      if (err instanceof CodexStartError) this.setNotStarted(true);
      throw err;
    }
    this.missing = false;
    this.setNotStarted(false);
    return rpc;
  }

  private async loadModels(rpc: RpcClient, refresh = false): Promise<ModelOption[]> {
    const pending = this.modelReads.get(rpc);
    if (pending) return pending;
    const cached = this.models.get(rpc);
    if (cached && !refresh) return cached;
    const read = this.listModels(rpc);
    this.modelReads.set(rpc, read);
    try { return await read; }
    finally { this.modelReads.delete(rpc); }
  }

  private async listModels(rpc: RpcClient): Promise<ModelOption[]> {
    const out: ModelOption[] = [];
    let cursor: string | null = null;
    do {
      const page: ModelListResponse = await rpc.request<ModelListResponse>('model/list', cursor ? { cursor } : {});
      for (const m of page.data) {
        if (m.hidden) continue;
        out.push({
          id: m.id, label: m.displayName || m.id, isDefault: m.isDefault,
          efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort ?? null,
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    this.models.set(rpc, out);
    return out;
  }

  /** The thread's model when the server offers it; otherwise the default (a model named only in
      config.toml can be one the server rejects). */
  private pickModel(model: string | null, models: ModelOption[]): string | null {
    if (model !== null && models.some((m) => m.id === model)) return model;
    return models.find((m) => m.isDefault)?.id ?? models[0]?.id ?? model;
  }

  private setNotStarted(value: boolean): void {
    if (this.notStarted === value) return;
    this.notStarted = value;
    this.refreshBanners();
  }

  private setNoAnswer(value: boolean): void {
    if (this.noAnswer === value) return;
    this.noAnswer = value;
    this.refreshBanners();
  }

  private refreshBanners(): void {
    for (const run of this.threads.values()) {
      const banner = this.banner;
      if (run.state.banner !== banner) this.apply(run, { op: 'meta', patch: { banner } });
    }
  }

  private track(thread: Thread, rpc: RpcClient | null, s: { owner: Owner; cwd: string; models: ModelOption[]; model: string | null; mode: ModeId; safety?: SafetyLevel; ownMode: ModeId | null }): ThreadRun {
    const run: ThreadRun = {
      project: this.agent?.projectFor?.(thread.id), id: thread.id, emit: null, rpc: null, turnId: null, lastTurnId: null, pending: new Map(), sendingAnswers: new Set(),
      older: [], cursor: null, more: rpc !== null, reads: 'turns', lastUpdatedAt: null, lastStatus: null,
      modeChanged: false, modePicked: false, turnUnder: null, sentPreset: null, strictReady: false,
      modelChosen: !!s.model && (rpc !== null || s.model === thread.model), poll: null, seen: new Map(),
      state: {
        sessionId: thread.id, provider: 'codex', owner: s.owner, title: thread.name || titleFromPreview(thread.preview ?? ''), cwd: s.cwd,
        items: [], hasOlder: false, turn: 'idle', model: s.model, models: s.models, mode: s.mode, modes: MODES,
        ...(s.safety !== undefined ? { safety: s.safety, ownMode: s.ownMode } : {}),
        banner: this.banner,
      },
    };
    this.threads.set(run.id, run);
    if (rpc) this.claim(run, rpc);
    return run;
  }

  /** The thread is now loaded on this server process. */
  private claim(run: ThreadRun, rpc: RpcClient): void {
    run.rpc = rpc;
    this.loaded.add(run.id);
    this.released.delete(run.id);
    void this.refreshLoaded(rpc);
  }

  /** Loads a thread here before writing to it: the first message after opening (a chat opens
      read-only), or after a restart. Another process holding it makes the chat elsewhere. */
  private async attach(run: ThreadRun, rpc: RpcClient): Promise<boolean> {
    if (run.rpc === rpc && !rpc.closed) return true;
    const models = await this.loadModels(rpc);
    let resumed: ThreadResumeResponse;
    try {
      resumed = await this.resume(run, rpc, { threadId: run.id, excludeTurns: true, ...codexAgentOptions(this.agent, run.state.cwd, false, run.project), ...this.resumePermissions(run) });
    } catch (err) {
      if (!isWriterError(err)) throw err;
      this.apply(run, { op: 'meta', patch: { owner: 'elsewhere', turn: 'idle', banner: this.banner } });
      if (run.emit) this.startPoll(run, rpc);
      return false;
    }
    this.stopPoll(run);
    this.claim(run, rpc);
    // The thread's own model and sandbox, unless the owner picked others here.
    const patch: Partial<ChatState> = {
      owner: 'here', banner: this.banner, models,
      model: run.modelChosen ? run.state.model : this.pickModel(resumed.model, models),
    };
    run.strictReady = run.state.safety === 'strict';
    if (run.modePicked) run.modeChanged = true;
    if (!run.modeChanged && run.state.safety !== 'strict' && resumed?.sandbox) patch.mode = modeOf(resumed.sandbox);
    this.apply(run, { op: 'meta', patch });
    return true;
  }

  /** Undoes claim() for a thread resumed here but not kept. */
  private unclaim(run: ThreadRun, rpc: RpcClient): void {
    run.rpc = null;
    this.released.add(run.id);
    if (!rpc.closed) void rpc.request('thread/unsubscribe', { threadId: run.id }).then(() => this.refreshLoaded(rpc), () => {});
  }

  /** Lets go of an idle thread so another app can write it. The server keeps it loaded, and the
      writer lock held, until it unloads it (live: about 60 s later, announced by thread/closed,
      which refreshes owned()); the protocol has no way to unload it sooner. */
  private release(run: ThreadRun): void {
    this.threads.delete(run.id);
    const rpc = run.rpc;
    run.rpc = null;
    this.released.add(run.id);
    if (rpc && !rpc.closed) {
      void rpc.request('thread/unsubscribe', { threadId: run.id }).then(() => this.refreshLoaded(rpc), () => {});
    }
  }

  private forget(run: ThreadRun): void {
    this.stopPoll(run);
    this.threads.delete(run.id);
  }

  private async refreshLoaded(rpc: RpcClient): Promise<void> {
    try {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page: ThreadLoadedListResponse = await rpc.request<ThreadLoadedListResponse>('thread/loaded/list', cursor ? { cursor } : {});
        ids.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor);
      if (!rpc.closed) {
        this.loaded = new Set(ids);
        for (const id of this.released) if (!this.loaded.has(id)) this.released.delete(id);
      }
    } catch {
      // The cache stays as it was; the next claim or release refreshes it.
    }
  }

  /** Reads older turns (newest first) until at least `want` items wait in `older`; returns the
      newest turn's status when this was the first page. */
  private async readTurns(run: ThreadRun, rpc: RpcClient, want: number): Promise<Turn['status'] | null> {
    let newest: Turn['status'] | null = null;
    while (run.more && run.older.length < want) {
      const first = run.cursor === null;
      const page = await rpc.request<ThreadTurnsListResponse>('thread/turns/list', {
        threadId: run.id, limit: TURNS_PER_REQUEST, sortDirection: 'desc', itemsView: 'full', ...(run.cursor ? { cursor: run.cursor } : {}),
      });
      if (first) newest = page.data[0]?.status ?? null;
      run.older = [...this.remember(run, [...page.data].reverse()), ...run.older];
      run.cursor = page.nextCursor;
      run.more = page.nextCursor !== null;
    }
    return newest;
  }

  /** Moves the newest page out of `older`, with its local images inlined (and only its own). */
  private async takePage(run: ThreadRun): Promise<ChatItem[]> {
    const page = run.older.slice(-PAGE);
    run.older = run.older.slice(0, run.older.length - page.length);
    return inlineImages(page);
  }

  /** The Codex browser stores its latest tab screenshot independently of the transcript. */
  private async syncBrowserCapture(run: ThreadRun, rpc: RpcClient): Promise<void> {
    if (this.withoutAttachments.has(rpc)) return;
    let cursor: string | null = null;
    const request = (run.captureRequest ?? 0) + 1;
    run.captureRequest = request;
    let latest: { id: string; src: string; at: number } | null = null;
    try {
      do {
        const page: ThreadAttachmentListResponse = await rpc.request('thread/attachment/list', { threadId: run.id, cursor, limit: 50 });
        for (const a of page.data) {
          const p = a.payload;
          if (a.attachmentType !== 'browser_preview' || !p || typeof p !== 'object' || Array.isArray(p)) continue;
          if (typeof p.screenshotUrl !== 'string' || !/^(data:image\/(?:jpeg|png|webp);base64,|https:\/\/)/i.test(p.screenshotUrl)) continue;
          if (!latest || latest.at <= a.createdAt) latest = { id: a.id, src: p.screenshotUrl, at: a.createdAt };
        }
        cursor = page.nextCursor;
      } while (cursor);
    } catch (err) {
      if (err instanceof RpcError && err.code === -32601) this.withoutAttachments.add(rpc);
      return;
    }
    if (this.threads.get(run.id) !== run || run.captureRequest !== request) return;
    const before = run.state.browserCapture;
    if (before?.id === latest?.id && before?.src === latest?.src) return;
    this.apply(run, { op: 'meta', patch: { browserCapture: latest ? { id: latest.id, src: latest.src } : null } });
  }

  /** Cap history before it reaches the page or the buffer of older turns. */
  private remember(run: ThreadRun, turns: Turn[]): ChatItem[] {
    const items = codexItems(turns).map(capChatItem);
    // A chat not held here may be followed later (it can turn up elsewhere while it is open).
    if (run.state.owner !== 'here') for (const item of items) run.seen.set(item.id, historyFingerprint(item));
    return items;
  }

  /** Read a bounded page first. Some servers only support reading the whole thread when
      another process holds it. Neither response carries the thread's sandbox or approval policy. */
  private async readInitialHistory(run: ThreadRun, rpc: RpcClient): Promise<void> {
    let newest: Turn['status'] | null;
    try {
      newest = await this.readTurns(run, rpc, PAGE);
    } catch {
      const whole = await rpc.request<ThreadReadResponse>('thread/read', { threadId: run.id, includeTurns: true });
      run.reads = 'whole';
      run.more = false;
      run.cursor = null;
      run.older = this.remember(run, whole.thread.turns);
      newest = whole.thread.turns.at(-1)?.status ?? null;
    }
    run.state = { ...run.state, turn: newest === 'inProgress' ? 'running' : 'idle' };
  }

  /** A chat another process writes is re-read every pollMs while it is open here. */
  private startPoll(run: ThreadRun, rpc: RpcClient): void {
    if (run.poll) return;
    let busy = false;
    run.poll = setInterval(() => {
      if (busy || rpc.closed) return;
      busy = true;
      void this.reread(run, rpc).finally(() => {
        busy = false;
      });
    }, this.pollMs);
    run.poll.unref?.();
  }

  private stopPoll(run: ThreadRun): void {
    if (run.poll) clearInterval(run.poll);
    run.poll = null;
  }

  /** The poll: a cheap metadata read; the newest turns are re-read only when the thread changed. */
  private async reread(run: ThreadRun, rpc: RpcClient): Promise<void> {
    let turns: Turn[];
    try {
      const { thread } = await rpc.request<ThreadReadResponse>('thread/read', { threadId: run.id, includeTurns: false });
      const recent = this.now() / 1000 - thread.updatedAt <= RECENT_WRITE_S;
      const changed = thread.updatedAt !== run.lastUpdatedAt || thread.status.type !== run.lastStatus;
      run.lastUpdatedAt = thread.updatedAt;
      run.lastStatus = thread.status.type;
      if (!changed && !recent && run.state.turn !== 'running') return;
      turns = run.reads === 'turns'
        ? [...(await rpc.request<ThreadTurnsListResponse>('thread/turns/list', {
          threadId: run.id, limit: RECENT_TURNS, sortDirection: 'desc', itemsView: 'full',
        })).data].reverse()
        : (await rpc.request<ThreadReadResponse>('thread/read', { threadId: run.id, includeTurns: true })).thread.turns;
    } catch {
      return; // try again next time
    }
    if (!run.poll || run.rpc || !run.emit) return;
    const hidden = new Set(run.older.map((i) => i.id));
    const changed = codexItems(turns).filter(item => !hidden.has(item.id)).map(capChatItem).filter(item => {
      const fingerprint = historyFingerprint(item);
      if (run.seen.get(item.id) === fingerprint) return false;
      run.seen.set(item.id, fingerprint);
      return true;
    });
    await this.syncBrowserCapture(run, rpc);
    if (!run.poll || run.rpc || !run.emit) return;
    for (const item of await inlineImages(changed)) this.apply(run, { op: 'upsert', item });
    const turn = turns.at(-1)?.status === 'inProgress' ? 'running' : 'idle';
    if (turn !== run.state.turn) this.apply(run, { op: 'meta', patch: { turn } });
    if (turn === 'idle' && run.state.owner === 'nobody') this.stopPoll(run);
  }

  // ── Notifications and server requests ───────────────────────────────────────────────────

  private enqueue(task: () => void | Promise<void>): void {
    // A handler failing on one odd message must not stop the ones after it.
    this.queue = this.queue.then(task).catch(() => {});
  }

  private setup(rpc: RpcClient): void {
    // A wedged server: the request fails with "Codex didn't answer" and the cards say so until
    // it answers again.
    rpc.onHealth((answering) => { if (!rpc.closed) this.setNoAnswer(!answering); });
    rpc.onClose(() => this.setNoAnswer(false));
    rpc.onNotification('*', (params, method) => this.enqueue(() => this.onNotification(rpc, method, params)));
    rpc.onRequest('item/tool/call', async (params: DynamicToolCallParams, id) => {
      const run = this.threads.get(params.threadId);
      if (!this.agent || run?.rpc !== rpc || !this.coordinator(run.state.cwd, run.project)) {
        throw new RpcError(-32601, 'Canvas tools are available only in the canvas agent');
      }
      if (run.project && params.tool === 'create_chat' && (!run.turnId || params.turnId !== run.turnId)) {
        return { success: false, contentItems: [{ type: 'inputText', text: 'The project turn changed.' }] };
      }
      const api = withCanvasThread(this.agent.api, () => 'codex:' + run.id);
      const result = await callCanvasTool(api, params, run.state.mode === 'full-access' ? null : (title, detail) =>
        this.confirmAgentTool(rpc, id, params.threadId, params.callId, title, detail), run.project?.tools);
      return { success: !result.isError, contentItems: [{ type: 'inputText', text: result.text }] };
    });
    // Work servers handle their own gates. A restored project server has
    // a separate provider prompt before its own exact-payload Canvas consent.
    rpc.onRequest('mcpServer/elicitation/request', async (params: McpServerElicitationRequestParams, id) => {
      const decline = { action: 'decline', content: null, _meta: null };
      const thread = params?.threadId;
      if (!thread || !this.tools.get(thread)?.some(t => t.name === params.serverName)) return decline;
      const run = this.threads.get(thread);
      if (!run || run.rpc !== rpc) return decline;
      if (run.project) {
        if (params.mode !== 'form') return decline;
        const schema = params.requestedSchema;
        if (!run.projectPrompts || !run.turnId || params.turnId && params.turnId !== run.turnId ||
            schema?.type !== 'object' || !schema.properties ||
            Object.keys(schema.properties).length || schema.required?.length ||
            typeof params.message !== 'string' || !params.message.trim()) return decline;
        const turn = run.turnId;
        const allowed = await this.confirmAgentTool(rpc, id, thread, null,
          'Allow this Codex tool call once?', params.message, {
            kind: 'other', action: 'Allow this Codex tool call once?', target: params.serverName,
            reason: 'Codex requires permission to call this tool. Canvas checks what can be shared separately.',
            trigger: 'Codex approval policy', providerOnce: 'Lets Codex call the tool once. Sending work to another project still needs your approval.',
            providerDeny: 'Stops this call before it reaches Canvas.',
          });
        if (!allowed || run.turnId !== turn || !run.projectPrompts || run.rpc !== rpc) return decline;
      }
      return { action: 'accept', content: {}, _meta: null };
    });
    rpc.onRequest('item/commandExecution/requestApproval', (params: CommandApproval, id) => this.allowsMeanwhile(params.threadId, rpc) && offersAccept(params) ? { decision: 'accept' } : this.waitForOwner(rpc, id, params.threadId, 'approval', (run, itemId) => {
      const decisions = decisionsFor(params);
      const title = params.kind === 'writeStdin' ? 'Send input to the running command?'
        : params.networkApprovalContext ? 'Allow network access?' : 'Allow this command?';
      const detail = [unwrapShell(params.command ?? ''), params.reason ?? ''].filter((s) => s !== '').join('\n\n');
      const raw = params.command;
      const info = raw ? commandInfo(raw, literalShellSource(raw), params.cwd ?? undefined)
        : { kind: 'command' as const, cwd: params.cwd ?? undefined };
      const amendment = decisions.always;
      this.apply(run, { op: 'upsert', item: {
        kind: 'approval', id: itemId, at: params.startedAtMs || this.now(), toolItemId: params.itemId, title, detail,
        info: { ...info, kind: params.kind === 'writeStdin' ? 'stdin' : params.networkApprovalContext ? 'network' : 'command',
          reason: params.reason ?? undefined, host: params.networkApprovalContext?.host,
          trigger: params.networkApprovalContext ? `Managed network approval for ${params.networkApprovalContext.host}.` : undefined,
          prefix: amendment && typeof amendment === 'object' && 'acceptWithExecpolicyAmendment' in amendment
            ? amendment.acceptWithExecpolicyAmendment.execpolicy_amendment : undefined,
          cancelOnDeny: decisions.deny === 'cancel' },
        alwaysLabel: decisions.alwaysLabel, status: 'pending',
      } });
      this.patch(run, params.itemId, { status: 'waiting' }, 'running');
      return { kind: 'approval', toolItemId: params.itemId, decisions };
    }));
    rpc.onRequest('item/fileChange/requestApproval', (params: FileChangeRequestApprovalParams, id) => this.allowsMeanwhile(params.threadId, rpc) ? { decision: 'accept' } : this.waitForOwner(rpc, id, params.threadId, 'approval', (run, itemId) => {
      const tool = run.state.items.find((i) => i.id === params.itemId);
      const detail = [tool?.kind === 'tool' ? tool.target : '', params.reason ?? '', params.grantRoot ? `Write access to ${params.grantRoot}` : '']
        .filter((s) => s !== '').join('\n\n');
      this.apply(run, { op: 'upsert', item: {
        kind: 'approval', id: itemId, at: params.startedAtMs || this.now(), toolItemId: params.itemId, title: 'Allow these edits?', detail,
        info: { kind: 'edit', reason: params.reason ?? undefined, cwd: run.state.cwd, grantRoot: params.grantRoot ?? undefined,
          writes: tool?.kind === 'tool' ? tool.diffs.flatMap(diff => diff.movedTo ? [diff.path, diff.movedTo] : [diff.path]) : undefined,
          target: tool?.kind === 'tool' ? tool.target : undefined },
        alwaysLabel: 'this session', status: 'pending',
      } });
      this.patch(run, params.itemId, { status: 'waiting' }, 'running');
      return { kind: 'approval', toolItemId: params.itemId, decisions: { always: 'acceptForSession', deny: 'decline', alwaysLabel: 'this session' } };
    }));
    rpc.onRequest('item/tool/requestUserInput', (params: ToolRequestUserInputParams, id) => this.waitForOwner(rpc, id, params.threadId, 'question', (run, itemId) => {
      const questions: Question[] = params.questions.map((q) => ({
        id: q.id, header: q.header, text: q.question, options: q.options ?? [], multiSelect: false, allowOther: q.isOther,
        ...(q.isSecret ? { isSecret: true } : {}),
      }));
      this.apply(run, { op: 'upsert', item: { kind: 'question', id: itemId, at: this.now(), questions, status: 'pending', answers: null } });
      return { kind: 'question', toolItemId: null, decisions: null };
    }));
    rpc.onRequest('*', (params: { threadId?: unknown }, _id, method) => {
      const run = typeof params?.threadId === 'string' ? this.threads.get(params.threadId) : undefined;
      if (run) this.enqueue(() => this.notice(run, 'warn', `Codex asked for something Agent canvas cannot answer yet (${method}); it was declined.`));
      throw new RpcError(-32601, `Agent canvas does not handle ${method}`);
    });
  }

  private async confirmAgentTool(rpc: RpcClient, id: number | string, threadId: string, toolItemId: string | null, title: string, detail: string, info?: OwnerAsk['info']): Promise<boolean> {
    const answer = await this.waitForOwner(rpc, id, threadId, 'approval', (run, itemId) => {
      this.apply(run, { op: 'upsert', item: {
        kind: 'approval', id: itemId, at: this.now(), toolItemId, title, detail, info, alwaysLabel: null, status: 'pending',
      } });
      return { kind: 'approval', toolItemId, cancelOnExpiry: true, decisions: { always: null, deny: 'decline', alwaysLabel: null } };
    });
    return (answer as { decision: string }).decision === 'accept';
  }

  /** Registers a server request in arrival order and replies when the owner answers. A request
      that expires (turn over, server gone) is never answered. */
  private waitForOwner(
    rpc: RpcClient, rpcId: number | string, threadId: string, prefix: Pending['kind'],
    show: (run: ThreadRun, itemId: string) => Omit<Pending, 'rpc' | 'rpcId' | 'reply'>,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.enqueue(() => {
        const run = this.threads.get(threadId);
        if (!run || run.rpc !== rpc) {
          reject(new RpcError(-32600, 'Agent canvas has no open chat for this thread'));
          return;
        }
        const itemId = `${prefix}-${++this.seq}`;
        run.pending.set(itemId, { ...show(run, itemId), rpc, rpcId, reply: resolve });
      });
    });
  }

  private async onNotification(rpc: RpcClient, method: string, params: any): Promise<void> {
    const run = typeof params?.threadId === 'string' ? this.threads.get(params.threadId) : undefined;
    if (method === 'thread/closed' || method === 'thread/started') void this.refreshLoaded(rpc);
    if (method === 'thread/closed' && typeof params?.threadId === 'string' && !this.resuming.has(params.threadId)) this.releaseTools(params.threadId);
    if (method === 'account/updated') this.usageAllowedAt = null;
    if (method === 'account/updated' || method === 'account/rateLimits/updated') { this.onAccountChanged?.(); return; }
    if (run && method === 'thread/attachment/updated' && params.attachmentType === 'browser_preview') {
      await this.syncBrowserCapture(run, rpc);
      return;
    }
    if (!run || run.rpc !== rpc) return;
    switch (method) {
      case 'turn/plan/updated': {
        const { plan, turnId } = params as TurnPlanUpdatedNotification;
        if (turnId === run.turnId) this.apply(run, { op: 'meta', patch: { plan } });
        return;
      }
      case 'turn/started':
        if ((params.turn as Turn).id === run.lastTurnId) return;
        run.turnId = (params.turn as Turn).id;
        this.turnLedger?.started(run.id, run.turnId, rpc.pid, this.now());
        this.apply(run, { op: 'meta', patch: { turn: 'running', plan: [] } });
        // A turn something else started (another program, Codex's own queue) carries no pick
        // made here: a pick still waiting goes on waiting for the next turn this app starts.
        if (!run.starting && run.modeChanged && !run.state.modeNext) {
          this.apply(run, { op: 'meta', patch: { modeNext: { allowing: run.state.mode === 'full-access' && run.state.safety === 'turbo' } } });
        }
        return;
      case 'thread/status/changed':
        if (params.status?.type === 'idle' && run.turnId) this.checkTerminal(run, rpc, run.turnId);
        return;
      case 'turn/completed':
        this.turnEnded(run, params.turn as Turn);
        return;
      case 'thread/settings/updated':
        this.settingsReported(run, params.threadSettings);
        return;
      case 'thread/name/updated':
        if (typeof params.threadName === 'string') this.apply(run, { op: 'meta', patch: { title: params.threadName } });
        return;
      case 'thread/prediction/updated': {
        // Codex's guess at the owner's next message after a turn: the composer offers it. Only the
        // latest finished turn's, and only while no other turn has started since.
        const { sourceTurnId, result } = params as ThreadPredictionUpdatedNotification;
        if (sourceTurnId !== run.lastTurnId || run.state.turn !== 'idle') return;
        const text = result.type === 'completed' ? result.text?.trim() ?? '' : '';
        this.apply(run, { op: 'meta', patch: { nextPrompt: text || null } });
        return;
      }
      case 'thread/closed':
        if (run.state.turn === 'running' && !this.stopping && !(run.turnId !== null && run.turnId === run.manualStopId)) {
          this.interrupted(run, { kind: 'killed', reason: 'Codex closed the thread mid-turn', at: this.now(), resetsAt: null });
        }
        this.settleOpen(run);
        run.rpc = null;
        this.loaded.delete(run.id);
        run.turnId = null;
        this.turnGone(run);
        this.apply(run, { op: 'meta', patch: { owner: 'nobody', turn: 'idle' } });
        return;
      case 'error':
        // A final error also ends the turn as failed; that notice is the one shown.
        if (params.willRetry) this.notice(run, 'warn', `${errorText(params.error as TurnError)} (retrying)`);
        return;
      case 'serverRequest/resolved':
        for (const [itemId, p] of run.pending) if (p.rpc === rpc && p.rpcId === params.requestId) this.expire(run, itemId, p);
        return;
    }
    await this.applyItemUpdates(run, itemUpdates(method, params, (id) => run.state.items.find((i) => i.id === id), this.now()));
  }

  private async applyItemUpdates(run: ThreadRun, updates: ChatUpdate[]): Promise<void> {
    for (const u of updates) {
      if (u.op === 'upsert' && u.item.kind === 'user') for (const item of await inlineImages([u.item])) this.apply(run, { op: 'upsert', item });
      else this.apply(run, u);
    }
  }

  /** A file poll can see a completion even when the live notification never arrived. */
  reconcileTurn(view: Pick<SessionView, 'rawStatus' | 'hostId' | 'providerTurnId'>): void {
    if (view.rawStatus !== 'completed' && view.rawStatus !== 'interrupted' && view.rawStatus !== 'failed') return;
    const run = view.hostId && this.threads.get(view.hostId);
    if (run && run.rpc && run.turnId && run.turnId === view.providerTurnId) this.checkTerminal(run, run.rpc, run.turnId);
  }

  private checkTerminal(run: ThreadRun, rpc: RpcClient, id: string): void {
    // Keep processing incoming turns and approvals during the lookup. A delayed
    // idle signal never expires a newer turn or a question that is still open.
    if (run.checkingTerminal === id) return;
    run.checkingTerminal = id;
    void rpc.request<ThreadTurnsListResponse>('thread/turns/list', {
      threadId: run.id, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded',
    }).then(page => this.enqueue(() => {
      const latest = page.data[0];
      if (this.threads.get(run.id) === run && run.rpc === rpc && run.turnId === id &&
        latest?.id === id && latest.status !== 'inProgress') this.turnEnded(run, latest);
    }), () => {}).finally(() => { if (run.checkingTerminal === id) delete run.checkingTerminal; });
  }

  private turnEnded(run: ThreadRun, turn: Turn): void {
    if (turn.status === 'completed') this.turnLedger?.completed(run.id, turn.id);
    if (run.lastTurnId === turn.id || (run.turnId && run.turnId !== turn.id)) return;
    run.lastTurnId = turn.id;

    for (const [itemId, p] of run.pending) this.expire(run, itemId, p);
    const manual = run.manualStopId === turn.id;
    delete run.manualStopId;
    if (turn.status === 'failed') {
      this.notice(run, 'error', errorText(turn.error));
      if (!manual) this.interrupted(run, codexFailure(turn.error, this.now()));
    }
    if (turn.status === 'interrupted') {
      // Interrupted without a Stop here: Codex (or another program) cut it off.
      this.notice(run, manual ? 'info' : 'error', manual ? 'Stopped' : 'Interrupted before it finished');
      if (!manual) this.interrupted(run, { kind: 'killed', reason: 'Codex interrupted the turn before it finished', at: this.now(), resetsAt: null });
    }
    if (turn.status === 'completed') this.interruptions.delete(run.id);
    run.turnId = null;
    this.turnGone(run);
    this.apply(run, { op: 'meta', patch: { turn: 'idle' } });
    if (!run.emit && !run.sendingAnswers.size && run.pending.size === 0) this.release(run);
  }

  /** Review Focus 4: the process died. Open chats it ran say so, nothing waits on it any more,
      and the next message starts a new one. */
  private serverExited(rpc: RpcClient, reason: Error): void {
    this.loaded.clear();
    this.released.clear();
    for (const id of [...this.tools.keys()]) this.releaseTools(id);
    for (const run of this.threads.values()) {
      if (run.rpc !== rpc) continue;
      const wasBusy = run.turnId !== null || run.pending.size > 0;
      this.settleOpen(run);
      run.rpc = null;
      this.turnGone(run);
      if (wasBusy) this.notice(run, 'error', `Codex stopped unexpectedly (${reason.message}). Your next message starts it again.`);
      if (wasBusy && !this.stopping && run.manualStopId !== run.turnId) {
        this.interrupted(run, { kind: 'killed', reason: `Lost the Codex worker before its turn finished (${reason.message})`, at: this.now(), resetsAt: null });
      }
      run.turnId = null;
      this.apply(run, { op: 'meta', patch: { turn: 'idle', owner: 'nobody', banner: this.banner } });
      if (!run.emit) this.threads.delete(run.id); // nobody is looking; the next open reads it afresh
    }
  }

  // ── State helpers ───────────────────────────────────────────────────────────────────────

  private run(sessionId: string): ThreadRun {
    const run = this.threads.get(sessionId);
    if (!run) throw new Error('This Codex chat is not open');
    return run;
  }

  /** A turn cut off by something other than the owner: the card says so until a new turn starts. */
  private interrupted(run: ThreadRun, i: SessionInterruption): void {
    this.interruptions.set(run.id, run.turnId ? { ...i, turnId: run.turnId } : i);
    if (run.turnId) this.turnLedger?.lost(run.id, run.turnId, i);
  }

  private apply(run: ThreadRun, u: ChatUpdate): void {
    if (u.op === 'meta' && u.patch.turn === 'running') this.interruptions.delete(run.id);
    applyEngineUpdate(run, u);
    this.onTaskUpdate?.(run.id, u, run.state, this.interruptions.has(run.id));
  }

  /** Changes fields of one item (optionally only while its status is `onlyFrom`). */
  private patch(run: ThreadRun, id: string, fields: Record<string, unknown>, onlyFrom?: string): void {
    const item = run.state.items.find((i) => i.id === id);
    if (!item || (onlyFrom !== undefined && (item as { status?: string }).status !== onlyFrom)) return;
    this.apply(run, { op: 'upsert', item: { ...item, ...fields } as ChatItem });
  }

  /** The process running this thread's turn is gone: nothing waits any more, and what ran or
      streamed has stopped. */
  private settleOpen(run: ThreadRun): void {
    for (const [itemId, p] of run.pending) this.expire(run, itemId, p);
    for (const item of run.state.items) {
      if (item.kind === 'tool' && (item.status === 'running' || item.status === 'waiting')) this.apply(run, { op: 'upsert', item: { ...item, status: 'failed' } });
      if ((item.kind === 'assistant' || item.kind === 'reasoning') && item.streaming) this.apply(run, { op: 'upsert', item: { ...item, streaming: false } });
    }
  }

  private expire(run: ThreadRun, itemId: string, p: Pending): void {
    p.onDismiss?.();
    if (p.cancelOnExpiry) p.reply({ decision: 'decline' });
    run.pending.delete(itemId);
    this.patch(run, itemId, { status: 'expired' }, 'pending');
  }

  private notice(run: ThreadRun, level: 'info' | 'warn' | 'error', text: string): void {
    this.apply(run, { op: 'upsert', item: { kind: 'notice', id: `notice-${++this.seq}`, at: this.now(), level, text } });
  }
}
