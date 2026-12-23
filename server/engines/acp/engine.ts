// AcpEngine: sessions with any ACP agent the owner configured (docs/acp.md). Codex logins share
// a process per initial model. Other agents share one per agent. A session's chat lives here
// (ChatState, changed only through applyUpdate), with its permission requests, queued messages,
// and the folder its fs and terminal requests are confined to. Cards come from views().
import { rulesBlock } from '../../../shared/communicationRules.ts';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type * as acp from '@agentclientprotocol/sdk';
import type { ResolveClaude } from '../claude/runtime.ts';
import { acpCardId, adapterLogin, adapterPairs, CLAUDE_ADAPTER_HIDDEN_MODES, isClaudeAdapter, isCodexLogin, showsInNewSession, showsInOwnerPicker, type AcpAgentConfig, type AcpBadge } from '../../../shared/acp.ts';
import { promptLine } from '../../../shared/attachments.ts';
import type { NewSessionRequest, ProviderOptions } from '../../../shared/bridge.ts';
import type { ApprovalAnswer, ChatItem, ChatState, ChatUpdate, ImageRef, ModelOption, ModeOption } from '../../../shared/chat.ts';
import { permissionMode } from './permissions.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import type { SessionInterruption, SessionView } from '../../../shared/types.ts';
import { isSecretPath } from '../../safety/profile.ts';
import { prepareSandbox, type PreparedSandbox } from '../../safety/sandbox.ts';
import { folderOf } from '../../activity.ts';
import { gitBranchOf } from '../../gitBranch.ts';
import { applyEngineUpdate } from '../chatLog.ts';
import type { BusySession, ChatEngine, SendGuard, StartOptions } from '../engine.ts';
import type { ProjectProfile } from '../../agent/project.ts';
import type { OwnerAsk, SessionToolsOffer, StdioServer } from '../../browser/offer.ts';
import { AcpConnection, type ClientHandlers, type SpawnLike } from './connection.ts';
import { approvalItem, modelsOf, modesOf, recentSteps, stopNotice, UpdateMapper, type Choices } from './map.ts';
import { legacyContinuation } from './continuation.ts';
import { childConfig, claudeTranscriptPath, claudeTranscriptModel, reported, sessionConfig } from './model.ts';
import { TEXT_MAX, type AcpRecord, type AcpRecords } from './records.ts';
import { locate, readText, writeText } from './scope.ts';
import { promptBlocks } from './prompt.ts';
import { Terminals } from './terminals.ts';
import { answerBody, openQuestion } from '../../../shared/outcome.ts';
import { lastTurnOutcome } from '../../../shared/turnOutcomes.ts';
import { finalAnswer } from '../../../shared/finalAnswer.ts';

/** The id of the agent's thinking option, a select of category thought_level, or null. */
function effortConfigOf(options: acp.SessionConfigOption[] | null | undefined): string | null {
  return options?.find((o) => o.category === 'thought_level' && o.type === 'select')?.id ?? null;
}

/** Images saved for an agent that takes none, when main gives no attachments folder. */
async function keepInTemp(images: ImageRef[]): Promise<{ name: string; path: string }[]> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-canvas-acp-'));
  const out: { name: string; path: string }[] = [];
  for (const [i, img] of images.entries()) {
    const data = /^data:[^;,]+;base64,(.*)$/s.exec(img.dataUrl)?.[1];
    if (data === undefined) continue;
    const name = `image-${i + 1}.${img.mime.split('/')[1] ?? 'png'}`;
    await fs.writeFile(path.join(dir, name), Buffer.from(data, 'base64'), { mode: 0o600 });
    out.push({ name, path: path.join(dir, name) });
  }
  return out;
}

export const QUITTING = 'Agent canvas is quitting';
/** An agent process with nothing running and no chat open is stopped after this long. */
const IDLE_MS = 10 * 60_000;
/** Work the agent began with no prompt open (see Run.unprompted) counts as over after this long
    with nothing from it and no tool call still running, when the agent never says it ended. */
const UNPROMPTED_QUIET_MS = 20_000;
/** Updates that only a model at work sends: what starts work no prompt asked for. */
const WORK_STARTS = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call']);

/** Per-turn token use, when the agent reports it (usage_update): for usage analytics. */
/** One turn's tokens, from the prompt response's `usage` (an agent that reports it), for usage
    analytics: `turn` is the user message's item id. */
export interface AcpTurnUsage {
  sessionId: string; agent: string; cwd: string; model: string; turn: string; at: number;
  input: number; output: number; cacheRead: number; cacheWrite: number;
}

export interface AcpUsage { sessionId: string; agent: string; used: number; size: number; cost: { amount: number; currency: string } | null; at: number }

export interface AcpEngineOptions {
  /** The agents in Settings now. */
  agents(): AcpAgentConfig[];
  /** The program an agent's command runs, or null when it is not installed. */
  resolve(agent: AcpAgentConfig): Promise<string | null>;
  /** The environment agent processes and terminals start from (childEnv). */
  env: Record<string, string>;
  claude?: {
    resolve: ResolveClaude;
    read(env: Record<string, string>): Promise<ProviderOptions>;
  };
  /** Plain codex-acp logins use the native resolver for both model/list and CODEX_PATH. */
  codex?: {
    resolve(): Promise<string | null>;
    read(path: string, env: Record<string, string>): Promise<ProviderOptions>;
  };
  records: AcpRecords;
  onTaskUpdate?(sessionId: string, update: ChatUpdate, state?: ChatState, interrupted?: boolean): void;
  /** The cards changed (a turn began or ended, a permission waits): the source republishes. */
  onChange?(): void;
  onUsage?(u: AcpUsage): void;
  /** A turn ended and the agent said how many tokens it took. */
  onTurnUsage?(u: AcpTurnUsage): void;
  /** Keeps original images for a limited or text-only agent (AttachmentStore.keepImages). */
  keepImages?(images: ImageRef[]): Promise<{ name: string; path: string }[]>;
  spawn?: SpawnLike;
  now?: () => number;
  idleMs?: number;
  /** How long unprompted work may go quiet before it counts as over (tests shorten it). */
  unpromptedQuietMs?: number;
  handshakeMs?: number;
  shell?: string;
  version?: string;
  /** The safety level saved for a session (shared/safety.ts), by its local id, or null when none was. */
  safetyOf?: (id: string) => SafetyLevel | null | undefined;
  /** Prepares a Strict session's sandbox for a command (server/safety/sandbox.ts by default);
      it throws when the sandbox cannot start, and the command is then not run. */
  sandbox?: (o: { cwd: string; key: string }) => Promise<PreparedSandbox>;
  /** The owner's home folder, where Strict looks for secrets (os.homedir() by default). */
  home?: string;
  /** The owner's communication rules in force now, or null: read at each session/new, load and resume. */
  rules?: () => string | null;
  /** The app's own tools for a work session (the browser desk and others, server/browser/offer.ts):
      stdio MCP servers the agent starts for the session. Asked at session/new, load and resume. */
  sessionTools?: SessionToolsOffer;
  /** A project orchestrator's role, by card id: an orchestrator that runs on a named profile
      through its adapter (electron/main.ts projectFor). Asked at start and on every reopen. */
  projectFor?(cardId: string): ProjectProfile | undefined;
  /** The orchestrator's tools as a stdio MCP server for the adapter (server/agent/toolsMcp.ts). */
  projectTools?(project: ProjectProfile): StdioServer;
}

/** What an orchestrator may do itself: the app's tools and reading. Edits, moves, deletes,
    commands and fetches it hands to workers, as it does on the native engines (tools: []). */
const ORCHESTRATOR_REFUSES = new Set(['edit', 'delete', 'move', 'execute', 'fetch']);
const ORCHESTRATOR_HANDS_OFF = 'A project orchestrator does not change files or run commands itself: hand this to a worker with start_task or continue_chat.';

/** How an orchestrator's instructions reach the adapter. Claude's takes them, with no built-in
    tools and only the app's MCP server, in `_meta`; others (codex-acp) take ACP's systemPrompt. */
export function orchestratorParams(agent: AcpAgentConfig | undefined, project: ProjectProfile, rules: string | null): Record<string, unknown> {
  const text = rules === null ? project.prompt : `${project.prompt}\n\n${rulesBlock(rules)}`;
  if (isClaudeAdapter(agent)) return { _meta: { systemPrompt: { append: text }, claudeCode: { options: { tools: [], strictMcpConfig: true } } } };
  return { systemPrompt: { mode: 'append', content: [{ type: 'text', text }] } };
}

/** A session's offered stdio servers as session/new, load and resume take them (ACP's McpServerStdio). */
const mcpServersOf = (tools: readonly StdioServer[] | null): acp.McpServer[] =>
  (tools ?? []).map((t) => ({ name: t.name, command: t.command, args: t.args, env: Object.entries(t.env).map(([name, value]) => ({ name, value })) }));

/** What a session holds of an offer: null for none, so the next attach asks again. */
const held = (tools: StdioServer[] | undefined): StdioServer[] | null => (tools && tools.length > 0 ? tools : null);

/** ACP has no standard field for added instructions in the protocol version this app speaks, so the
    rules go in `_meta.systemPrompt.append`, which Claude Code's ACP adapter (claude-agent-acp)
    appends to its system prompt. Agents that know no such key ignore it (Gemini CLI, codex-acp). */
export function acpRulesMeta(rules: string | null): { _meta?: { systemPrompt: { append: string } } } {
  return rules === null ? {} : { _meta: { systemPrompt: { append: rulesBlock(rules) } } };
}

type PendingKind = 'permission' | 'scope' | 'ask';
interface Pending {
  kind: PendingKind;
  toolItemId: string | null;
  choices: Choices | null;
  /** A permission: the agent's answer. A scope ask: true to allow. */
  resolve(answer: acp.RequestPermissionResponse | boolean): void;
  /** An ask of the app's own (askOwner): the owner's answer, and whether "Always allow" was offered. */
  ask?: { always: boolean; answer(a: ApprovalAnswer): void; onDismiss?(): void };
}

interface PendingStarts {
  count: number;
  updates: Map<string, acp.SessionUpdate[]>;
}

interface Queued { itemId: string; text: string; images: ImageRef[] }

interface Run {
  record: AcpRecord;
  conn: AcpConnection | null;
  state: ChatState;
  emit: ((u: ChatUpdate) => void) | null;
  mapper: UpdateMapper;
  /** The real path of the session's folder: what fs and terminal requests may touch freely. */
  root: string | null;
  turn: boolean;
  /** The agent works with no prompt open: it began a turn on its own after the last prompt
      returned (Claude Code does when a background task it started finishes). ACP v1 has no
      message for that, so it starts with the agent's first output and ends at the cost-bearing
      usage update Claude Code's adapter sends at the turn's result, else after a quiet spell. */
  unprompted: boolean;
  quiet: NodeJS.Timeout | null;
  queue: Queued[];
  pending: Map<string, Pending>;
  /** Paths outside the folder the owner allowed for this session ("Always allow"). */
  allowedOutside: Set<string>;
  modeReports: number;
  permissionModes: string[];
  changingMode?: Promise<void>;
  /** Codex snapshots the sandbox on turn/start even when the adapter accepts a new mode live. */
  turnMode?: string;
  modeConfigId?: string;
  modelConfigId: string | null;
  /** The agent's thinking option (a select of category thought_level), when it offers one. */
  effortConfigId?: string | null;
  /** The model and thinking pair Agent canvas last applied to a Claude adapter's session. Its
      chat shows this pair, not the adapter's own selector ("default", "opus"). */
  profile?: { model: string; effort: string } | null;
  nextModelRead?: number;
  /** Terminal ids embedded in tool rows: terminal → tool item. */
  terminalRows: Map<string, string>;
  stateSince: number;
  /** Set while it attaches (load/resume), so two callers share one attach. */
  attaching: Promise<void> | null;
  /** The app's own tools servers offered to this session's agent process (opts.sessionTools), if any. */
  tools?: StdioServer[] | null;
  /** Set when this conversation is a project orchestrator on a named profile. */
  project?: ProjectProfile;
}

/** A prompt's turn runs, or work the agent began on its own. */
const isWorking = (r: Pick<Run, 'turn' | 'unprompted'>): boolean => r.turn || r.unprompted;

/** The first suggestion of a prompt_suggestions_update as text; null for an empty list. */
function suggestionText(update: unknown): string | null {
  const first = (update as { suggestions?: { prompt?: { type?: string; text?: unknown }[] }[] }).suggestions?.[0];
  const text = (first?.prompt ?? []).flatMap(b => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n').trim();
  return text || null;
}

const badgeOf = (r: AcpRecord, agent: AcpAgentConfig | undefined): AcpBadge =>
  ({ id: r.agent, name: agent?.name ?? r.agentName, icon: agent?.icon ?? r.icon });

const sameLaunch = (a: AcpAgentConfig, b: AcpAgentConfig) =>
  a.command === b.command && JSON.stringify(a.args) === JSON.stringify(b.args) && JSON.stringify(a.env) === JSON.stringify(b.env);

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A cut-off turn as the card's "interrupted": a usage or rate limit the agent named, a turn
    limit, else an error. */
export function interruptionKind(reason: acp.StopReason | null, error?: string): 'limit' | 'error' {
  if (reason === 'max_tokens' || reason === 'max_turn_requests') return 'limit';
  if (reason === null && error !== undefined && /\b(usage|rate)[ -]limit|quota|too many requests|\b429\b/i.test(error)) return 'limit';
  return 'error';
}

/** The agent's process may still hold the conversation in memory (Switch subscription waits). */
export class ConversationLive extends Error {
  constructor() { super('This login still has the conversation open. Try again in a few minutes.'); }
}

export class AcpEngine implements ChatEngine {
  readonly provider = 'acp' as const;
  readonly banner = null;
  /** Turns cut off by the agent's process ending, by session id (the store's "interrupted"). */
  readonly interruptions = new Map<string, SessionInterruption>();
  private readonly runs = new Map<string, Run>();
  /** Agent session id → local id, for routing what an agent sends. */
  private readonly bySession = new Map<string, string>();
  private readonly conns = new Map<string, Promise<AcpConnection>>();
  private readonly idleTimers = new Map<AcpConnection, NodeJS.Timeout>();
  /** Share concurrent reads only. A new visit can follow a login or runtime change. */
  private readonly codexReads = new Map<AcpAgentConfig, Promise<ProviderOptions>>();
  /** The modes and models each agent offered last, for New session's pickers. */
  private readonly offered = new Map<string, { agent: AcpAgentConfig; modes: ModeOption[]; models: ModelOption[] }>();
  /** Updates for a session not registered yet (sent before session/new answered). */
  private readonly starts = new WeakMap<AcpConnection, PendingStarts>();
  private signingOut?: (agent: AcpAgentConfig) => boolean;
  private readonly connectionAgents = new WeakMap<Promise<AcpConnection>, AcpAgentConfig>();
  private readonly idleStops = new WeakSet<AcpConnection>();
  private readonly terminals: Terminals;
  private readonly now: () => number;
  private seq = 0;
  private stopping = false;

  constructor(private readonly opts: AcpEngineOptions) {
    this.now = opts.now ?? Date.now;
    for (const r of opts.records.all()) {
      // session/prompt belongs to the stdio connection. Loading history on a new connection
      // cannot reattach its outstanding request; only its response closes this receipt.
      const lost = r.interruption ?? (r.activePrompt && !r.manualStop ? { kind: 'killed' as const,
        reason: 'The agent connection ended before it returned a result for this prompt.',
        at: r.lastPromptAt ?? r.updatedAt, resetsAt: null } : undefined);
      if (lost) this.interruptions.set(r.id, lost);
    }
    this.terminals = new Terminals({ env: () => opts.env, shell: opts.shell ?? (process.env.SHELL || '/bin/zsh') });
  }

  // ── Cards ─────────────────────────────────────────────────────────────────────────────

  views(): SessionView[] {
    const agents = new Map(this.opts.agents().map((a) => [a.id, a]));
    return this.opts.records.all().map((r): SessionView => {
      const run = this.runs.get(r.id);
      const waiting = run ? [...run.pending.values()].length > 0 : false;
      const working = run ? isWorking(run) : false;
      const items = run?.state.items ?? [];
      const lastTool = working ? items.findLast(i => i.kind === 'tool') : undefined;
      const activeModel = r.activeModel ?? reported(r.model);
      // A finished answer's Question waits on the owner until they reply, as a Claude or Codex card's does (server/state.ts).
      const asked = !waiting && !working ? r.openQuestion ?? null : null;
      return {
        id: acpCardId(r.id), provider: 'acp', acp: badgeOf(r, agents.get(r.agent)), hostId: null,
        name: run?.state.title || r.title, cwd: r.cwd, folder: folderOf(r.cwd),
        state: waiting || asked !== null ? 'needs_you' : working ? 'working' : 'idle', need: waiting ? 'permission' : asked !== null ? 'question' : null,
        activity: waiting ? 'Wants permission' : asked ?? (working ? (lastTool?.kind === 'tool' && lastTool.status === 'running' ? lastTool.action?.target || lastTool.target : 'Thinking') : null),
        ...(asked !== null ? { askedInAnswer: true as const } : {}),
        // Only a finished turn's: while one runs, the last outcome is the previous turn's.
        ...(!working && r.outcome ? { outcome: r.outcome } : {}),
        ...(working && run ? { recentSteps: recentSteps(run.state.items) } : {}),
        rawStatus: waiting ? 'waiting' : working ? 'busy' : 'idle',
        stateSince: run?.stateSince ?? r.updatedAt, startedAt: r.startedAt, branch: gitBranchOf(r.cwd), model: activeModel, effort: r.effort ?? null,
        ...(typeof r.lastPromptAt === 'number' && Number.isFinite(r.lastPromptAt) ? { lastPromptAt: r.lastPromptAt } : {}),
        lastPrompt: r.lastPrompt, lastAnswer: r.lastAnswer, subagents: [],
        owner: run?.conn && !run.conn.closed ? 'here' : 'nobody', ownerNote: null, host: null,
      };
    });
  }

  private changed(run?: Run): void {
    if (run) run.stateSince = this.now();
    this.opts.onChange?.();
  }

  // ── ChatEngine ────────────────────────────────────────────────────────────────────────

  async previousContinuation(id: string, key: string, since: number) {
    const record = this.opts.records.get(id);
    if (!record) return;
    const file = claudeTranscriptPath(record, this.agentFor(id), this.opts.env);
    if (!file) return;
    // A previous process's unfinished stdio prompt is a lost turn on
    // relaunch. Never promote activePrompt alone to a running attempt.
    const lost = record.activePrompt && this.interruptions.get(id);
    const snapshot = lost ? { ...record, activePrompt: undefined, interruption: lost } : record;
    const result = await legacyContinuation(file, snapshot, key, since).catch(() => undefined);
    if (this.opts.records.get(id) === record) return result;
  }

  permissionState(id: string) { return this.runs.get(id)?.state; }

  async open(id: string, emit: (u: ChatUpdate) => void): Promise<ChatState> {
    const run = this.runFor(id);
    run.emit = emit;
    this.cancelIdle(run.conn);
    if (!run.conn || run.conn.closed) await this.attach(run).catch(() => {});
    await this.refreshModel(run.record);
    return run.state;
  }

  close(id: string): void {
    const run = this.runs.get(id);
    if (!run) return;
    run.emit = null;
    if (!run.conn) this.pruneUnlisted();
    this.scheduleIdle(run.conn);
  }

  async loadOlder(): Promise<void> { /* a session's whole history arrives at once */ }

  async send(id: string, text: string, images: ImageRef[], guard?: SendGuard): Promise<void> {
    this.refuseIfStopping();
    const run = this.runFor(id);
    if (!run.conn || run.conn.closed) {
      // A process can exit after main restored the pick. session/load may reset both selectors.
      const { model, effort } = run.state;
      await this.attach(run);
      if (!run.conn || run.conn.closed) throw new Error(run.state.banner ?? `${this.nameOf(run)} is not running`);
      if ((isCodexLogin(run.conn.agent) || run.profile) && model && effort && (run.state.model !== model || run.state.effort !== effort)) {
        await this.setModelProfile(id, model, effort);
      }
    }
    if (run.state.owner !== 'here') throw new Error(run.state.banner ?? `${this.nameOf(run)} cannot continue this conversation`);
    guard?.(run.turn ? 'turn' : 'idle');
    const itemId = `user-${++this.seq}`;
    if (run.turn) {
      // A guarded delivery must never fall into the adapter's in-memory next-turn queue.
      if (guard) return this.steer(run, run.conn, { itemId, text, images }, guard);
      run.queue.push({ itemId, text, images });
      this.apply(run, { op: 'upsert', item: { kind: 'user', id: itemId, at: this.now(), text, images, queued: true } });
      return;
    }
    await this.startTurn(run, { itemId, text, images }, guard);
  }

  async interrupt(id: string): Promise<void> {
    const run = this.runFor(id);
    // An ask of the app's own waits on no agent request: Stop denies it whatever the turn does.
    const asks = [...run.pending].filter(([, p]) => p.kind === 'ask');
    for (const [itemId, p] of asks) this.expire(run, itemId, p);
    if (asks.length > 0) this.changed(run);
    if (!run.turn || !run.conn) return;
    // The spec: every permission still waiting is answered `cancelled`; the turn then ends with
    // stop reason `cancelled`.
    for (const [itemId, p] of run.pending) this.expire(run, itemId, p);
    const conn = run.conn;
    const prompt = run.record.activePrompt;
    if (run.state.acpSteering) this.apply(run, { op: 'meta', patch: { acpSteering: false } });
    await this.opts.records.patch(id, { manualStop: true });
    if (run.turn && run.conn === conn && run.record.activePrompt === prompt) conn.cancel(run.record.sessionId);
  }

  async answerApproval(id: string, approvalId: string, answer: ApprovalAnswer): Promise<void> {
    const run = this.runFor(id);
    const p = run.pending.get(approvalId);
    if (!p) throw new Error('This approval is no longer waiting');
    if (p.kind === 'ask') {
      if (answer === 'allowAlways' && !p.ask?.always) throw new Error('"Always allow" is not offered for this request');
      run.pending.delete(approvalId);
      p.ask?.answer(answer);
    } else if (p.kind === 'scope') {
      run.pending.delete(approvalId);
      p.resolve(answer !== 'deny');
      if (answer === 'allowAlways') {
        const item = run.state.items.find((i) => i.id === approvalId);
        if (item?.kind === 'approval') run.allowedOutside.add(item.detail.split('\n')[0]!);
      }
    } else {
      const option = answer === 'allow' ? p.choices?.allow : answer === 'allowAlways' ? p.choices?.always : p.choices?.deny;
      if (!option) throw new Error(answer === 'allowAlways' ? '"Always allow" is not offered for this request' : 'The agent offered no such choice');
      run.pending.delete(approvalId);
      p.resolve({ outcome: { outcome: 'selected', optionId: option } });
    }
    this.patch(run, approvalId, { status: answer === 'allow' ? 'allowed' : answer === 'allowAlways' ? 'allowedAlways' : 'denied' });
    if (p.toolItemId) this.patch(run, p.toolItemId, { status: answer === 'deny' ? 'denied' : 'running' }, 'waiting');
    this.changed(run);
  }

  /** An approval card for something one of the app's own tools gates (ChatEngine.askOwner). It
      waits like a scope ask: answered through answerApproval, denied when the turn is stopped or
      ends, the agent's process ends or the engine stops. "Always allow" is the asker's to remember. */
  askOwner(id: string, ask: OwnerAsk): Promise<ApprovalAnswer> {
    const run = this.runs.get(id);
    if (!run || !run.conn || run.conn.closed || this.stopping || ask.signal?.aborted) {
      ask.onDismiss?.();
      return Promise.resolve('deny');
    }
    const itemId = `approval-${++this.seq}`;
    this.apply(run, { op: 'upsert', item: {
      kind: 'approval', id: itemId, at: this.now(), toolItemId: null, info: { kind: 'other', cwd: run.record.cwd, ...ask.info },
        title: ask.title, detail: ask.detail, alwaysLabel: ask.alwaysLabel, status: 'pending',
    } });
    return new Promise<ApprovalAnswer>((resolve) => {
      const withdraw = () => {
        const pending = run.pending.get(itemId);
        if (pending) { this.expire(run, itemId, pending); this.changed(run); }
      };
      run.pending.set(itemId, { kind: 'ask', toolItemId: null, choices: null, resolve: () => {}, ask: {
        always: ask.alwaysLabel !== null, onDismiss: ask.onDismiss,
        answer: a => { ask.signal?.removeEventListener('abort', withdraw); resolve(a); },
      } });
      ask.signal?.addEventListener('abort', withdraw, { once: true });
      this.changed(run);
    });
  }

  async answerQuestion(): Promise<void> {
    throw new Error('ACP agents ask no questions here');
  }

  async setModel(id: string, model: string): Promise<void> {
    const run = this.runFor(id);
    if (!run.conn || run.modelConfigId === null) throw new Error(`${this.nameOf(run)} offers no model choice here`);
    const res = await run.conn.request('session/set_config_option', { sessionId: run.record.sessionId, configId: run.modelConfigId, value: model });
    run.profile = null;
    const m = modelsOf(res.configOptions);
    run.effortConfigId = effortConfigOf(res.configOptions);
    this.apply(run, { op: 'meta', patch: m ? { models: m.models, model: m.model } : { model } });
    this.reportModes(run, res.configOptions);
    this.configModel(run, res.configOptions);
    this.changed();
    this.remember(run);
  }

  /** Set the model first, since the thinking levels on offer follow it. */
  async setModelProfile(id: string, model: string, effort: string): Promise<void> {
    const run = this.runFor(id);
    const provider = adapterPairs(run.conn?.agent ?? this.agentOf(run));
    if (provider && (!run.conn || run.conn.closed)) await this.attach(run);
    if (provider === 'claude' && run.conn) {
      const current = this.agentOf(run);
      if (!current || !sameLaunch(run.conn.agent, current)) throw new Error('The Claude login changed. Reopen this chat.');
    }
    if (!provider) throw new Error(`${this.nameOf(run)} takes a model only`);
    if (provider === 'codex' && !run.state.models.some(m => m.id === model)) {
      throw new Error(`${this.nameOf(run)} does not offer ${model} in this session. Refresh the connection.`);
    }
    // A model selector can reset permissions. Only replay a preset already
    // acknowledged for this chat, never a fresh draft or an orchestrator.
    const picked = !run.project && this.opts.records.get(id)?.mode;
    await this.setModel(id, model);
    if (!run.conn || !run.effortConfigId) throw new Error(`${this.nameOf(run)} offers no thinking level for this model`);
    const res = await run.conn.request('session/set_config_option', { sessionId: run.record.sessionId, configId: run.effortConfigId, value: effort });
    this.reportModes(run, res.configOptions);
    this.configModel(run, res.configOptions);
    if (provider === 'codex' && modelsOf(res.configOptions)?.model !== model) {
      throw new Error(`${this.nameOf(run)} did not confirm the requested model ${model}.`);
    }
    const confirmed = res.configOptions.find(o => o.category === 'thought_level' && o.type === 'select');
    if (confirmed?.type !== 'select' || confirmed.currentValue !== effort) {
      throw new Error(`${this.nameOf(run)} did not confirm the requested thinking level ${effort}.`);
    }
    if (picked && picked !== run.state.mode && picked === this.opts.records.get(id)?.mode) {
      await this.matchPermissions(run, run.state.safety ?? 'auto', picked, false, true);
      if (provider === 'codex' && (run.state.model !== model || run.state.effort !== effort)) {
        throw new Error(`${this.nameOf(run)} changed the selected model or thinking level during setup.`);
      }
    }
    // Claude returns aliases such as opus. Codex reports exact ids and can update them live.
    if (provider === 'claude') run.profile = { model, effort };
    this.apply(run, { op: 'meta', patch: { model, effort } });
    this.changed();
  }

  /** An orchestrator's model on an adapter that takes no pairs: the model when the
      adapter offers it, then its thinking level when it has one. Otherwise its own default stays,
      and the chat says so. */
  private async orchestratorModel(run: Run, model: string | null, effort: string | null): Promise<void> {
    if (!model) return;
    if (run.modelConfigId === null || !run.state.models.some(m => m.id === model)) {
      this.notice(run, 'info', `${this.nameOf(run)} does not offer ${model}, so this orchestrator uses its default model.`);
      return;
    }
    if (model !== run.state.model) await this.setModel(run.record.id, model);
    if (!effort || !run.conn || !run.effortConfigId) return;
    const res = await run.conn.request('session/set_config_option', { sessionId: run.record.sessionId, configId: run.effortConfigId, value: effort }).catch(() => null);
    if (res) { this.configModel(run, res.configOptions); this.apply(run, { op: 'meta', patch: { effort } }); }
  }

  async setMode(id: string, mode: string): Promise<void> {
    const run = this.runFor(id);
    if (adapterPairs(run.conn?.agent) && ['bypassPermissions', 'agent-full-access', 'full-access'].includes(mode)) {
      throw new Error(`Unknown mode: ${mode}. Use Full access in Permissions.`);
    }
    return this.applyMode(run, mode);
  }

  private async applyMode(run: Run, mode: string): Promise<void> {
    if (!run.conn || run.permissionModes.length === 0) throw new Error(`${this.nameOf(run)} offers no modes here`);
    if (!run.permissionModes.includes(mode)) throw new Error(`Unknown mode: ${mode}`);
    const reports = run.modeReports;
    if (run.modeConfigId) {
      const { configOptions } = await run.conn.request('session/set_config_option', {
        sessionId: run.record.sessionId, configId: run.modeConfigId, value: mode,
      });
      this.reportModes(run, configOptions);
      if (isCodexLogin(run.conn.agent)) this.configModel(run, configOptions);
      if (run.modeReports === reports) throw new Error(`${this.nameOf(run)} did not report the selected mode.`);
    } else {
      await run.conn.request('session/set_mode', { sessionId: run.record.sessionId, modeId: mode });
    }
    // ACP acknowledges with an empty response. A provider can separately report a fallback
    // (including the same mode it was already using) before that acknowledgement arrives.
    if (run.modeReports === reports) this.apply(run, { op: 'meta', patch: { mode } });
    if (run.state.mode !== mode) throw new Error(`${this.nameOf(run)} applied ${run.state.mode} instead of the requested mode ${mode}.`);
    await this.opts.records.patch(run.record.id, { mode });
    this.remember(run);
  }

  /** Generic agents keep their workflow mode. Named logins negotiate a matching
      permission preset before Canvas changes its own approval behaviour. */
  async setSafety(id: string, level: SafetyLevel): Promise<void> {
    const run = this.runFor(id);
    if (run.changingMode) throw new Error('A permission change is already pending.');
    if (adapterPairs(this.agentOf(run))) {
      run.changingMode = this.changePermissions(run, level);
      try { await run.changingMode; } finally { run.changingMode = undefined; }
    }
    const waits = run.turn && run.turnMode !== undefined && run.turnMode !== run.state.mode;
    this.apply(run, { op: 'meta', patch: { safety: level,
      ...(waits ? { modeNext: { allowing: level === 'turbo' } } : run.state.modeNext ? { modeNext: null } : {}),
    } });
    if (level === 'strict') run.allowedOutside.clear();
  }

  private async changePermissions(run: Run, level: SafetyLevel): Promise<void> {
    if (!run.conn || run.conn.closed) await this.attach(run);
    const previous = run.state.mode;
    try {
      await this.matchPermissions(run, level, previous, run.state.safety === 'strict');
    } catch (err) {
      // Some adapters acknowledge with a different mode. Restore the last confirmed
      // one. If that also fails, checkActiveMode blocks a prompt under the mismatch.
      if (previous !== run.state.mode) await this.applyMode(run, previous);
      throw err;
    }
  }

  private async matchPermissions(run: Run, level: SafetyLevel, current: string, leavingStrict = false, explicit = false): Promise<void> {
    const provider = adapterPairs(run.conn?.agent);
    if (!provider) throw new Error('The login is unavailable.');
    const mode = permissionMode(provider, level, run.permissionModes, current, leavingStrict);
    if (explicit && mode !== current) throw new Error(`Unknown mode: ${current} at this safety level.`);
    if (explicit || mode !== run.state.mode) await this.applyMode(run, mode);
    else if (this.opts.records.get(run.record.id)?.mode !== mode) await this.opts.records.patch(run.record.id, { mode });
  }

  async moveHere(): Promise<boolean> { return true; }

  async rename(id: string, title: string): Promise<void> {
    const run = this.runs.get(id);
    if (run) this.apply(run, { op: 'meta', patch: { title } });
    await this.opts.records.patch(id, { title, updatedAt: this.now() });
    this.changed();
  }

  async start(req: NewSessionRequest, options: StartOptions = {}): Promise<string> {
    this.refuseIfStopping();
    const agent = this.opts.agents().find((a) => a.id === req.agent);
    if (!agent) throw new Error(req.agent ? `No ACP agent "${req.agent}" in Settings` : 'Choose an ACP agent');
    // Only a verified owner choice can use a named login that is hidden from agent-driven starts.
    if (!(options.ownerProfile ? showsInOwnerPicker(agent) : showsInNewSession(agent))) throw new Error(`${agent.name} is hidden from New session. Turn on "Show in New session" for it in Settings › ACP agents.`);
    const conn = await this.connect(agent, req.cwd, req.model);
    const run = await this.newRun(conn, agent, req, options);
    const record = run.record;
    try {
      if (req.model && req.effort && adapterPairs(agent)) await this.setModelProfile(record.id, req.model, req.effort);
      else if (options.project) await this.orchestratorModel(run, req.model, req.effort);
      else if (req.model && req.model !== run.state.model) await this.setModel(record.id, req.model);
      // A model switch can change its available modes. Validate the final mode before prompting.
      if (options.project) {
        // An orchestrator reads and delegates: the adapter's read-only or asking mode, where it has one.
        const mode = ['read-only', 'default'].find(m => run.state.modes.some(o => o.id === m));
        if (mode && mode !== run.state.mode) await this.setMode(record.id, mode);
      } else if (adapterPairs(agent)) {
        await this.matchPermissions(run, req.safety ?? 'auto', req.mode ?? run.state.mode, false, !!req.mode);
      } else if (req.mode) await this.setMode(record.id, req.mode);
      if (isCodexLogin(agent) && req.model && req.effort && (run.state.model !== req.model || run.state.effort !== req.effort)) {
        throw new Error(`${agent.name} changed the selected model or thinking level during setup.`);
      }
      this.checkActiveMode(run);
    } catch (error) {
      this.bySession.delete(record.sessionId);
      this.runs.delete(record.id);
      this.releaseTools(run);
      await this.opts.records.remove(record.id);
      this.scheduleIdle(conn);
      this.changed();
      throw error;
    }
    this.remember(run);
    await this.startTurn(run, { itemId: `user-${++this.seq}`, text: req.text, images: req.images });
    return record.id;
  }

  /** The agent's own session id for a card's record, if this engine knows it. */
  sessionOf(id: string): string | undefined { return this.opts.records.get(id)?.sessionId; }

  /** Whether the agent's process may still hold this conversation in memory. */
  holds(agent: string, sessionId: string): boolean {
    return [...this.runs.values()].some(r => r.record.agent === agent && r.record.sessionId === sessionId && !!r.conn && !r.conn.closed);
  }

  /** An orchestrator moved here from another login (Switch subscription). Its conversation was
      copied into this agent's login, so it is loaded (session/load replays it) rather than created.
      One card per conversation: a record this agent already has for it is used again. Throws
      `ConversationLive` while this agent's process may still hold it in memory, since loading it
      again there could answer from the older copy. */
  async adopt(req: { agent: string; sessionId: string; cwd: string; title: string; model: string | null; effort: string | null }, project: ProjectProfile): Promise<string> {
    this.refuseIfStopping();
    const agent = this.opts.agents().find((a) => a.id === req.agent);
    if (!agent) throw new Error(`No ACP agent "${req.agent}" in Settings`);
    const same = (r: AcpRecord) => r.agent === agent.id && r.sessionId === req.sessionId;
    if (this.holds(agent.id, req.sessionId)) throw new ConversationLive();
    const known = this.opts.records.all().find(same);
    const at = this.now();
    let record: AcpRecord;
    if (known) {
      const old = this.runs.get(known.id);
      if (old) { this.releaseTools(old); this.runs.delete(known.id); }
      await this.opts.records.patch(known.id, { cwd: req.cwd, updatedAt: at });
      record = this.opts.records.get(known.id) ?? { ...known, cwd: req.cwd, updatedAt: at };
    } else {
      record = {
        id: randomUUID(), agent: agent.id, agentName: agent.name, icon: agent.icon, sessionId: req.sessionId, cwd: req.cwd,
        title: req.title.slice(0, 120), startedAt: at, updatedAt: at, lastPrompt: null, lastAnswer: null, model: null, mode: null,
      };
      await this.opts.records.put(record);
      this.pruneUnlisted();
    }
    const run = this.track(record, null);
    run.project = project;
    if (isCodexLogin(agent) && req.model) run.state = { ...run.state, model: req.model };
    project.bind?.(acpCardId(record.id));
    await this.attach(run);
    if (!run.conn) {
      const why = run.state.banner ?? `${agent.name} could not reopen this conversation.`;
      this.runs.delete(record.id);
      if (!known) await this.opts.records.remove(record.id);
      this.changed();
      throw new Error(why);
    }
    try {
      if (req.model && req.effort && adapterPairs(agent)) await this.setModelProfile(record.id, req.model, req.effort);
      else await this.orchestratorModel(run, req.model, req.effort);
      const mode = ['read-only', 'default'].find(m => run.state.modes.some(o => o.id === m));
      if (mode && mode !== run.state.mode) await this.setMode(record.id, mode);
    } catch (err) {
      // The conversation is here and readable; the model it asked for is not, and the chat says so.
      this.notice(run, 'warn', `${agent.name} kept its own model: ${errText(err)}`);
    }
    this.remember(run);
    this.changed();
    return record.id;
  }

  async options(agentId?: string): Promise<ProviderOptions> {
    const config = this.opts.agents().find(a => a.id === agentId);
    const cached = config && this.offered.get(config.id);
    const o = config && cached && sameLaunch(cached.agent, config) ? cached : undefined;
    if (config && adapterLogin(config)?.provider === 'claude' && this.opts.claude) {
      const snapshot = structuredClone(config);
      if (!await this.opts.resolve(snapshot)) throw new Error('Claude adapter is unavailable.');
      const { models, model, effort } = await this.opts.claude.read({ ...this.opts.env, ...snapshot.env });
      const current = this.opts.agents().find(a => a.id === config.id);
      if (!current || !sameLaunch(current, snapshot) || this.signingOut?.(snapshot)) throw new Error('The Claude login changed. Choose the profile again.');
      return { models, model, effort, modes: o?.modes ?? [], mode: '' };
    }
    if (config && isCodexLogin(config) && this.opts.codex) {
      let pending = this.codexReads.get(config);
      if (!pending) {
        const codex = this.opts.codex;
        pending = this.codexPath().then(path => codex.read(path, { ...this.opts.env, ...config.env }));
        this.codexReads.set(config, pending);
      }
      try {
        const { models, model, effort } = await pending;
        const current = this.opts.agents().find(a => a.id === config.id);
        if (!current || !sameLaunch(current, config)) throw new Error('The Codex login changed. Choose the profile again.');
        // Native permission presets are unrelated to ACP modes.
        return { models, model, effort, modes: o?.modes ?? [], mode: '' };
      } finally {
        if (this.codexReads.get(config) === pending) this.codexReads.delete(config);
      }
    }
    // These are capabilities from this connection. session/new resolves its own current values.
    return { models: o?.models.map(m => ({ ...m, isDefault: false })) ?? [], model: null, effort: null, modes: o?.modes ?? [], mode: '' };
  }

  lost(): void { /* ACP sessions are only ever run here */ }

  owned(): Set<string> {
    return new Set([...this.runs.values()].filter((r) => r.conn && !r.conn.closed).map((r) => r.record.id));
  }

  releasing(): Set<string> { return new Set(); }

  busy(): BusySession[] {
    return [...this.runs.values()].flatMap((r): BusySession[] =>
      r.pending.size > 0 ? [{ sessionId: r.record.id, reason: 'approval' }] : isWorking(r) ? [{ sessionId: r.record.id, reason: 'turn' }] : []);
  }

  /** Quit: nothing new starts; every agent process and terminal is stopped. */
  async stop(): Promise<void> {
    this.stopping = true;
    for (const t of this.idleTimers.values()) clearTimeout(t);
    for (const r of this.runs.values()) this.stopQuiet(r);
    this.idleTimers.clear();
    for (const run of this.runs.values()) {
      for (const [itemId, p] of run.pending) if (p.kind === 'ask') this.expire(run, itemId, p);
      this.releaseTools(run);
    }
    this.terminals.releaseAll();
    const conns = await Promise.allSettled([...this.conns.values()]);
    await Promise.allSettled(conns.flatMap((c) => (c.status === 'fulfilled' ? [c.value.stop()] : [])));
    this.conns.clear();
    await this.opts.records.flush();
  }

  // ── Sessions ──────────────────────────────────────────────────────────────────────────

  /** A provider can send updates before session/new returns the id. Buffer those updates
      only for this connection and only until all its pending starts have registered. */
  private async newRun(conn: AcpConnection, agent: AcpAgentConfig, req: NewSessionRequest, options: StartOptions): Promise<Run> {
    if (this.signingOut?.(agent) || conn.closed) throw new Error('This agent connection has closed. Try again after refreshing Account.');
    const starts = this.starts.get(conn)!;
    starts.count++;
    // The record's id is not known before session/new answers: the offer asks for it when it is used.
    let recordId: string | null = null;
    // A coordinator (a project orchestrator) gets its own tools and instructions, never the work tools.
    const project = options.project;
    let tools: StdioServer[] | null = null;
    try {
      if (project && !this.opts.projectTools) throw new Error('Project orchestrators cannot run on this agent.');
      tools = project ? [this.opts.projectTools!(project)] : held(this.opts.sessionTools?.stdio({ provider: 'acp', id: () => recordId, cwd: req.cwd }));
      const rules = this.opts.rules?.() ?? null;
      const res = await conn.request('session/new', { cwd: req.cwd, mcpServers: mcpServersOf(tools),
        ...(project ? orchestratorParams(agent, project, rules) : acpRulesMeta(rules)) } as acp.NewSessionRequest);
      const at = this.now();
      const record: AcpRecord = {
        id: randomUUID(), agent: agent.id, agentName: agent.name, icon: agent.icon, sessionId: res.sessionId, cwd: req.cwd,
        title: options.title ?? structuredClone(promptLine(req.text).trim().split('\n')[0]!.slice(0, 120)), startedAt: at, updatedAt: at,
        lastPrompt: null, lastAnswer: null, model: null, mode: null,
      };
      options.onAllocated?.(acpCardId(record.id));
      await this.opts.records.put(record);
      this.pruneUnlisted();
      const run = this.track(record, conn);
      recordId = record.id;
      run.tools = tools;
      if (project) { run.project = project; project.bind?.(acpCardId(record.id)); }
      if (req.safety && req.safety !== run.state.safety) run.state = { ...run.state, safety: req.safety };
      this.setUp(run, res.modes, res.configOptions);
      return run;
    } catch (err) {
      if (recordId === null) for (const t of tools ?? []) t.release();
      this.scheduleIdle(conn);
      throw err;
    } finally {
      if (--starts.count === 0) starts.updates.clear();
    }
  }

  /** The records file caps its card list. Drop retired sessions once neither the list nor
      a process or subscriber owns them, including histories a provider could never replay. */
  private pruneUnlisted(): void {
    const listed = new Set(this.opts.records.all().map(r => r.id));
    for (const [id, run] of this.runs) {
      if (!listed.has(id) && !run.conn && !run.emit && !run.turn && !run.pending.size && !run.attaching && !run.queue.length) {
        this.runs.delete(id);
        this.interruptions.delete(id);
        this.releaseTools(run);
      }
    }
  }

  /** The session's tools offer ends with the process that ran its servers, or with the run. */
  private releaseTools(run: Run): void {
    for (const t of run.tools ?? []) t.release();
    run.tools = null;
  }

  private runFor(id: string): Run {
    const known = this.runs.get(id);
    if (known) return known;
    const record = this.opts.records.get(id);
    if (!record) throw new Error('This ACP session is not known');
    return this.track(record, null);
  }

  private track(record: AcpRecord, conn: AcpConnection | null): Run {
    const agent = this.opts.agents().find((a) => a.id === record.agent);
    const run: Run = {
      record, conn, emit: null, mapper: new UpdateMapper(`acp-${record.id.slice(0, 8)}`, this.now), root: null, turn: false, unprompted: false, quiet: null, queue: [],
      pending: new Map(), allowedOutside: new Set(), modeReports: 0, permissionModes: [], modelConfigId: null, terminalRows: new Map(), stateSince: record.updatedAt, attaching: null,
      state: {
        sessionId: record.id, provider: 'acp', acp: badgeOf(record, agent), owner: conn ? 'here' : 'nobody', title: record.title, cwd: record.cwd,
        items: [], hasOlder: false, turn: 'idle', plan: [], model: record.model, models: [], mode: record.mode ?? '', modes: [],
        safety: this.opts.safetyOf?.(record.id) ?? 'auto', banner: null,
      },
    };
    this.runs.set(record.id, run);
    if (conn) this.bind(run, conn);
    return run;
  }

  private bind(run: Run, conn: AcpConnection): void {
    run.conn = conn;
    this.bySession.set(run.record.sessionId, run.record.id);
    const early = this.starts.get(conn)!.updates;
    for (const u of early.get(run.record.sessionId) ?? []) this.onUpdate(run, u);
    early.delete(run.record.sessionId);
  }

  private setUp(run: Run, modes: acp.SessionModeState | null | undefined, configOptions: acp.SessionConfigOption[] | null | undefined): void {
    this.configModel(run, configOptions);
    const m = modesOf(modes, configOptions);
    run.modeConfigId = configOptions?.find(o => o.category === 'mode' && o.type === 'select')?.id;
    const models = modelsOf(configOptions);
    run.modelConfigId = models?.configId ?? null;
    run.effortConfigId = effortConfigOf(configOptions);
    this.apply(run, { op: 'meta', patch: {
      owner: 'here', banner: null, modes: m.modes, mode: m.mode, models: models?.models ?? [], model: models?.model ?? run.record.model,
    } });
  }

  private reportModes(run: Run, config: acp.SessionConfigOption[]): void {
    const modes = modesOf(null, config);
    if (!modes.mode) return;
    run.modeConfigId = config.find(o => o.category === 'mode' && o.type === 'select')?.id;
    run.modeReports++;
    this.apply(run, { op: 'meta', patch: modes });
  }

  private configModel(run: Run, options: acp.SessionConfigOption[] | null | undefined): void {
    const r = this.opts.records.get(run.record.id)!;
    const config = sessionConfig(options, !!run.conn && path.basename(run.conn.agent.command) === 'claude-agent-acp');
    if (!config) return;
    if (isCodexLogin(run.conn?.agent)) {
      this.apply(run, { op: 'meta', patch: { model: config.selector, effort: config.effort } });
    }
    const switched = (r.model !== null && r.model !== config.selector) ||
      (r.model === null && !!r.activeModel && !!config.active && config.active !== r.activeModel) ||
      (r.configModel !== undefined && r.configModel !== config.active);
    const effortChanged = r.configEffort !== undefined && r.configEffort !== config.effort;
    const activeModel = switched ? config.active : r.activeModel ?? config.active;
    const effort = switched || effortChanged ? config.effort : r.effort ?? config.effort;
    if (r.model === config.selector && r.configModel === config.active && r.activeModel === activeModel && r.effort === effort && r.configEffort === config.effort) return;
    void this.opts.records.patch(r.id, { model: config.selector, activeModel, effort, configModel: config.active, configEffort: config.effort,
      ...(switched || effortChanged ? { modelSince: this.now(), modelReportedAt: undefined } : {}) });
  }

  /** Backfill old records without attaching to a running session or starting its agent. */
  async refreshSavedModels(): Promise<void> {
    for (const r of this.opts.records.all()) await this.refreshModel(r);
  }

  private async refreshModel(record: AcpRecord): Promise<void> {
    const agent = this.opts.agents().find(a => a.id === record.agent);
    const evidence = await claudeTranscriptModel(record, agent, this.opts.env);
    const r = this.opts.records.get(record.id);
    if (!evidence || !r || evidence.at < (r.modelSince ?? 0)) return;
    // Legacy records saved explicit changes without a selector timestamp.
    if (r.activeModel === undefined && reported(r.model) && r.model !== evidence.model && evidence.at < r.updatedAt) return;
    const older = evidence.at < (r.modelReportedAt ?? 0);
    if (older && (r.activeModel !== evidence.model || r.effort || !evidence.effort)) return;
    const effort = evidence.effort ?? r.configEffort ?? null;
    if (r.activeModel === evidence.model && r.effort === effort && evidence.at <= (r.modelReportedAt ?? 0)) return;
    await this.opts.records.patch(r.id, { activeModel: evidence.model, effort, modelReportedAt: Math.max(evidence.at, r.modelReportedAt ?? 0) });
    this.changed();
  }

  private remember(run: Run): void {
    if (!run.conn) return;
    this.offered.set(run.record.agent, { agent: run.conn.agent, modes: run.state.modes, models: run.state.models });
  }

  /** Brings a past session back on a live process: load (its history replayed into the chat),
      else resume (no history), else read-only with a notice. Never throws for a known cause:
      the chat's banner says why. */
  private attach(run: Run): Promise<void> {
    run.attaching ??= this.attachOnce(run).finally(() => { run.attaching = null; });
    return run.attaching;
  }

  private async attachOnce(run: Run): Promise<void> {
    const name = this.nameOf(run);
    const agent = this.opts.agents().find((a) => a.id === run.record.agent);
    const fail = (banner: string) => { this.apply(run, { op: 'meta', patch: { owner: 'nobody', banner, turn: 'idle' } }); };
    if (!agent) return fail(`${name} is no longer in Settings → ACP agents, so this conversation is read-only.`);
    let conn: AcpConnection;
    try {
      conn = await this.connect(agent, run.record.cwd, run.state.model);
    } catch (err) {
      return fail(errText(err));
    }
    if (!conn.canLoad && !conn.canResume) {
      this.scheduleIdle(conn);
      this.bySession.delete(run.record.sessionId);
      fail(`${name} can't reopen past conversations (it offers no session/load), so this one is read-only here. Start a new session to continue.`);
      return;
    }
    run.conn = conn;
    this.bySession.set(run.record.sessionId, run.record.id);
    // An orchestrator comes back as one: its tools and instructions again, never the work tools.
    run.project ??= this.opts.projectFor?.(acpCardId(run.record.id));
    const extra = (): Record<string, unknown> => {
      const rules = this.opts.rules?.() ?? null;
      return run.project ? orchestratorParams(agent, run.project, rules) : acpRulesMeta(rules);
    };
    // One offer per run: a session that still has its own is not offered a second.
    run.tools ??= run.project ? (this.opts.projectTools ? [this.opts.projectTools(run.project)] : null)
      : held(this.opts.sessionTools?.stdio({ provider: 'acp', id: () => run.record.id, cwd: run.record.cwd }));
    const mcpServers = mcpServersOf(run.tools);
    try {
      if (conn.canLoad) {
        // The history comes again as updates, before load answers: it replaces what was shown.
        run.mapper.reset();
        this.apply(run, { op: 'reset', state: { ...run.state, items: [], plan: [] } });
        const res = await conn.request('session/load', { sessionId: run.record.sessionId, cwd: run.record.cwd, mcpServers, ...extra() } as acp.LoadSessionRequest);
        for (const u of run.mapper.close(run.state.items)) this.apply(run, u);
        this.setUp(run, res?.modes, res?.configOptions);
      } else {
        const res = await conn.request('session/resume', { sessionId: run.record.sessionId, cwd: run.record.cwd, mcpServers, ...extra() } as acp.ResumeSessionRequest);
        this.setUp(run, res.modes, res.configOptions);
        if (run.state.items.length === 0) this.notice(run, 'info', `${name} continues this conversation, but cannot show its earlier messages.`);
      }
      // A reopened session may come back in the agent's default mode: the one picked for this
      // conversation (kept in its record) is put back, so a resume never drops it.
      const picked = this.opts.records.get(run.record.id)?.mode;
      if (!run.project && adapterPairs(conn.agent)) {
        // Never turn a legacy Canvas-only Turbo into provider bypass on open.
        const level = run.state.safety ?? 'auto';
        const restore = level === 'turbo' && !['bypassPermissions', 'agent-full-access', 'full-access'].includes(picked ?? '') ? 'auto' : level;
        await this.matchPermissions(run, restore, picked ?? run.state.mode);
      } else if (picked && picked !== run.state.mode) await this.setMode(run.record.id, picked);
      this.remember(run);
    } catch (err) {
      run.conn = null;
      this.scheduleIdle(conn);
      this.releaseTools(run);
      fail(`${name} could not reopen this conversation: ${errText(err)}`);
    }
    this.changed();
  }

  private checkActiveMode(run: Run): void {
    const provider = adapterPairs(run.conn?.agent);
    if (!provider || run.project) return;
    const mode = run.state.mode;
    const level = run.state.safety ?? 'auto';
    if (mode !== this.opts.records.get(run.record.id)?.mode ||
        (level !== 'turbo' && permissionMode(provider, level, run.permissionModes, mode) !== mode)) {
      throw new Error('The adapter changed its permission mode. Choose Permissions again before sending.');
    }
  }

  private async steer(run: Run, conn: AcpConnection, msg: Queued, guard: SendGuard): Promise<void> {
    const active = run.record.activePrompt;
    const unavailable = () => {
      guard('unavailable');
      throw new Error('This turn cannot be steered.');
    };
    if (!active || !run.state.acpSteering || !conn.canSteer) return unavailable();
    const { prompt } = await this.promptOf(conn, msg.text, msg.images);
    // Revalidate after asynchronous attachment preparation, just before the wire request.
    if (!run.turn || !run.state.acpSteering || run.conn !== conn || run.record.activePrompt !== active || run.pending.size || conn.ending)
      return unavailable();
    const current = this.agentOf(run);
    if (!current || !sameLaunch(conn.agent, current) || this.signingOut?.(conn.agent))
      throw new Error('The Codex login changed. Reopen the session before sending.');
    guard('turn');
    run.project?.beginMessage?.(msg.text, true);
    const result = await conn.steer(run.record.sessionId, prompt);
    if (result === 'unavailable') {
      // A missing method applies to all sessions on this process. An idle race
      // says nothing about another prompt, even on the same session.
      for (const r of this.runs.values()) {
        if (r.conn === conn && r.state.acpSteering && (!conn.canSteer || (r === run && r.record.activePrompt === active)))
          this.apply(r, { op: 'meta', patch: { acpSteering: false } });
      }
      return unavailable();
    }
    // ACP v1 does not echo the injected user item. An acknowledgement after the turn
    // closed still completes the claim, but must not append to another turn or replay.
    if (run.conn !== conn || !run.turn || run.record.activePrompt !== active) return;
    for (const u of run.mapper.close(run.state.items)) this.apply(run, u);
    this.apply(run, { op: 'upsert', item: { kind: 'user', id: msg.itemId, at: this.now(), text: msg.text, images: msg.images } });
    this.changed();
  }

  private async startTurn(run: Run, msg: Queued, guard?: SendGuard): Promise<void> {
    const conn = run.conn!;
    const name = this.nameOf(run);
    const { prompt, text } = await this.promptOf(conn, msg.text, msg.images);
    guard?.(run.turn ? 'turn' : 'idle');
    const current = this.agentOf(run);
    if (adapterPairs(conn.agent) && (!current || !sameLaunch(conn.agent, current))) {
      throw new Error('The provider login changed. Reopen the session before sending.');
    }
    if (this.signingOut?.(conn.agent) || conn.closed) throw new Error('This agent connection has closed. Try again after refreshing Account.');
    this.interruptions.delete(run.record.id);
    run.project?.beginMessage?.(msg.text, false);
    this.apply(run, { op: 'upsert', item: { kind: 'user', id: msg.itemId, at: this.now(), text: msg.text, images: msg.images } });
    this.apply(run, { op: 'meta', patch: { turn: 'running', plan: [] } });
    // A prompt sent while the agent works on its own joins that work: the prompt's turn owns it now.
    this.stopQuiet(run);
    run.unprompted = false;
    run.turn = true;
    this.cancelIdle(run.conn);
    const at = this.now();
    const saving = this.opts.records.patch(run.record.id, { activePrompt: msg.itemId, interruption: undefined, manualStop: false, lastPromptAt: at, lastPrompt: structuredClone(promptLine(text).slice(0, TEXT_MAX)), updatedAt: at,
      outcome: undefined, openQuestion: undefined });
    run.record = this.opts.records.get(run.record.id) ?? run.record;
    this.changed(run);
    try {
      await saving;
      if (run.changingMode) await run.changingMode;
      this.checkActiveMode(run);
    } catch (err) {
      run.turn = false;
      this.apply(run, { op: 'meta', patch: { turn: 'idle' } });
      await this.opts.records.patch(run.record.id, { activePrompt: undefined });
      this.changed(run);
      throw err;
    }
    if (run.conn !== conn || conn.closed || !run.turn) return;
    run.turnMode = isCodexLogin(conn.agent) ? run.state.mode : undefined;
    const response = conn.request('session/prompt', { sessionId: run.record.sessionId, prompt });
    // codex-acp explicitly excludes compaction and review from live injection.
    if (conn.canSteer && !/^\s*\/(compact|review)(?:\s|$)/.test(text))
      this.apply(run, { op: 'meta', patch: { acpSteering: true } });
    response.then(
      (res) => {
        if (run.conn !== conn || !run.turn || run.record.activePrompt !== msg.itemId) return;
        this.turnUsage(run, msg.itemId, (res as { usage?: unknown }).usage);
        this.turnEnded(run, res.stopReason);
      },
      (err: unknown) => {
        if (conn.ending || run.conn !== conn || !run.turn || run.record.activePrompt !== msg.itemId) return; // the exit handler says so
        this.notice(run, 'error', `${name}: ${errText(err)}`);
        this.turnEnded(run, null, errText(err));
      },
    );
  }

  /** The prompt's content blocks (prompt.ts): files by link, images as images when the agent
      takes them, else saved (keepImages, or a private temp folder) and linked. */
  private async promptOf(conn: AcpConnection, text: string, images: ImageRef[]): Promise<{ prompt: acp.ContentBlock[]; text: string }> {
    const keepImages = this.opts.keepImages ?? keepInTemp;
    return { prompt: await promptBlocks(text, images, {
      image: conn.canImage, agent: conn.agent, bedrock: this.opts.env.CLAUDE_CODE_USE_BEDROCK, keepImages,
    }), text };
  }

  /** ACP's `usage` on a prompt response (input counts what was not read from cache). */
  private turnUsage(run: Run, turn: string, usage: unknown): void {
    if (!this.opts.onTurnUsage || typeof usage !== 'object' || usage === null) return;
    const u = usage as Record<string, unknown>;
    const n = (k: string): number => (typeof u[k] === 'number' && Number.isFinite(u[k]) && (u[k] as number) >= 0 ? u[k] as number : 0);
    const input = n('inputTokens');
    const output = n('outputTokens') + n('thoughtTokens');
    if (input + output + n('cachedReadTokens') + n('cachedWriteTokens') === 0) return;
    this.opts.onTurnUsage({
      sessionId: run.record.id, agent: run.record.agent, cwd: run.record.cwd, model: this.opts.records.get(run.record.id)?.activeModel ?? reported(run.state.model) ?? 'Not reported', turn, at: this.now(),
      input, output, cacheRead: n('cachedReadTokens'), cacheWrite: n('cachedWriteTokens'),
    });
  }

  /** `error`: the prompt request failed (reason null). Queued messages go out only after a turn
      that ended normally or that the owner stopped; after a limit, a refusal or an error they are
      held (not sent), the chat says so, and the card is marked interrupted. */
  private turnEnded(run: Run, reason: acp.StopReason | null, error?: string): void {
    for (const u of run.mapper.close(run.state.items)) this.apply(run, u);
    for (const [itemId, p] of run.pending) this.expire(run, itemId, p);
    for (const item of run.state.items) {
      if (item.kind === 'tool' && (item.status === 'running' || item.status === 'waiting')) {
        this.apply(run, { op: 'upsert', item: { ...item, status: reason === 'end_turn' ? 'done' : 'failed' } });
      }
    }
    const n = reason ? stopNotice(reason, this.nameOf(run)) : null;
    if (n) this.notice(run, n.level, n.text);
    const cancelledByAgent = reason === 'cancelled' && !this.opts.records.get(run.record.id)?.manualStop;
    const cutOff = reason !== 'end_turn' && (reason !== 'cancelled' || cancelledByAgent);
    if (cutOff) {
      const why = n?.text ?? `${this.nameOf(run)}: ${error ?? 'the turn failed'}`;
      this.interruptions.set(run.record.id, { kind: cancelledByAgent ? 'killed' : interruptionKind(reason, error),
        reason: cancelledByAgent ? 'The agent cancelled the prompt before it finished.' : why, at: this.now(), resetsAt: null });
    }
    run.turn = false;
    this.apply(run, { op: 'meta', patch: { turn: 'idle' } });
    this.recordFinished(run, !cutOff, { activePrompt: undefined, manualStop: undefined, interruption: this.interruptions.get(run.record.id) });
    this.changed(run);
    void this.refreshModel(run.record);
    const next = cutOff ? undefined : run.queue.shift();
    if (next && run.conn && !run.conn.closed) {
      void this.startTurn(run, next).catch((err: unknown) => this.notice(run, 'error', `Not sent: ${errText(err)}`));
    } else {
      this.holdQueue(run);
      this.scheduleIdle(run.conn);
    }
  }

  /** A finished turn's card facts: its answer, and (unless it was cut off) what it amounts to and
      the Question it asks, by the rule the chat's badge and divider use. */
  private recordFinished(run: Run, finished: boolean, extra: Partial<AcpRecord> = {}): void {
    const answer = run.state.items.findLast(i => i.kind === 'assistant');
    const outcome = finished ? lastTurnOutcome(run.state.items) : undefined;
    const turnItems = run.state.items.slice(run.state.items.findLastIndex(i => i.kind === 'user') + 1);
    const asked = finished ? openQuestion(finalAnswer(turnItems).map(i => i.text).join('\n\n')) : null;
    void this.opts.records.patch(run.record.id, {
      ...extra, updatedAt: this.now(), title: run.state.title || run.record.title,
      ...(answer?.kind === 'assistant' ? { lastAnswer: structuredClone(answerBody(answer.text).slice(0, TEXT_MAX)) } : {}),
      outcome: outcome ? structuredClone(outcome) : undefined, openQuestion: asked ?? undefined,
    });
  }

  /** The agent began work with no prompt open (Run.unprompted): the card and the chat say Working. */
  private beginUnprompted(run: Run): void {
    run.unprompted = true;
    this.apply(run, { op: 'meta', patch: { turn: 'running' } });
    this.cancelIdle(run.conn);
    // The last turn's outcome and question are no longer what the session is at.
    void this.opts.records.patch(run.record.id, { outcome: undefined, openQuestion: undefined, updatedAt: this.now() });
    this.changed(run);
  }

  /** Work begun with no prompt is over: the card says what it came to, as after a prompt's turn. */
  private endUnprompted(run: Run): void {
    this.stopQuiet(run);
    if (!run.unprompted) return;
    run.unprompted = false;
    for (const u of run.mapper.close(run.state.items)) this.apply(run, u);
    this.apply(run, { op: 'meta', patch: { turn: 'idle' } });
    this.recordFinished(run, true);
    this.changed(run);
    if (!run.emit) this.scheduleIdle(run.conn);
  }

  /** Restarts the quiet spell after which unprompted work counts as over. A tool call still
      running (a long command, say) keeps it going. */
  private armQuiet(run: Run): void {
    this.stopQuiet(run);
    run.quiet = setTimeout(() => {
      run.quiet = null;
      if (!run.unprompted || run.turn) return;
      const running = run.state.items.some(i => i.kind === 'tool' && (i.status === 'running' || i.status === 'waiting'));
      if (running || run.pending.size > 0) this.armQuiet(run);
      else this.endUnprompted(run);
    }, this.opts.unpromptedQuietMs ?? UNPROMPTED_QUIET_MS);
    run.quiet.unref?.();
  }

  private stopQuiet(run: Run): void {
    if (run.quiet) clearTimeout(run.quiet);
    run.quiet = null;
  }

  /** The messages still queued are not sent: they stay in the chat as written, and a notice
      says they did not go out. */
  private holdQueue(run: Run): void {
    const held = run.queue.splice(0);
    if (held.length === 0) return;
    for (const q of held) this.patch(run, q.itemId, { queued: false });
    const what = held.length === 1 ? 'Your queued message was' : `Your ${held.length} queued messages were`;
    this.notice(run, 'warn', `${what} not sent. Send again when you are ready.`);
  }

  // ── Agent processes ───────────────────────────────────────────────────────────────────

  private refuseIfStopping(): void {
    if (this.stopping) throw new Error(QUITTING);
  }

  /** Compare the configuration that launched each process. An adapter id can
   * now point to a different login, or have been removed from Settings. */
  async reserveLogins(matches: (agent: AcpAgentConfig) => boolean): Promise<() => void> {
    if (this.signingOut) throw new Error('A profile is already signing out.');
    this.signingOut = matches;
    const release = () => { this.signingOut = undefined; };
    try {
      const opening = [...this.conns.values()].filter(c => matches(this.connectionAgents.get(c)!));
      const connections = new Set(await Promise.all(opening.map(c => c.catch(() => undefined))));
      for (const run of this.runs.values()) {
        if (!run.conn || run.conn.closed || !matches(run.conn.agent)) continue;
        if (run.turn || run.pending.size) throw new Error('Wait for this Claude profile’s current turn to finish, then sign out.');
        connections.add(run.conn);
      }
      if ([...connections].some(c => c && this.starts.get(c)?.count)) throw new Error('This profile is starting a session. Try again when it finishes.');
      await Promise.all([...connections].map(async c => {
        if (!c || c.closed) return;
        this.idleStops.add(c);
        await c.stop();
      }));
      return release;
    } catch (err) { release(); throw err; }
  }

  private async codexPath(): Promise<string> {
    const path = await this.opts.codex?.resolve();
    if (!path) throw new Error('Codex not found. Install Codex to use this profile.');
    return path;
  }

  private async connect(agent: AcpAgentConfig, cwd: string, model: string | null): Promise<AcpConnection> {
    this.refuseIfStopping();
    if (this.signingOut?.(agent)) throw new Error('This Claude profile is signing out.');
    // codex-acp sends thread/resume during session/load, before any per-session
    // selector can be applied. Its CODEX_CONFIG overrides are process-wide.
    const initialModel = isCodexLogin(agent) ? reported(model) : null;
    const cli = adapterLogin(agent)?.provider === 'claude' ? await this.opts.claude?.resolve() : undefined;
    this.refuseIfStopping();
    if (cli && this.signingOut?.(agent)) throw new Error('This Claude profile is signing out.');
    const key = JSON.stringify([agent.id, initialModel, cli?.revision]);
    const known = this.conns.get(key);
    if (known) {
      return known.then((c) => {
        // A process that died, or an agent whose command changed, is started afresh.
        const same = sameLaunch(c.agent, agent);
        if (!c.ending && same) { this.cancelIdle(c); return c; }
        if (this.conns.get(key) === known) this.conns.delete(key);
        if (!c.closed && !this.connectionBusy(c)) void c.stop();
        return this.connect(agent, cwd, model);
      }, () => {
        if (this.conns.get(key) === known) this.conns.delete(key);
        return this.connect(agent, cwd, model);
      });
    }
    const opening = (async () => {
      const program = await this.opts.resolve(agent);
      if (program === null) throw new Error(`${agent.name} is not installed: \`${agent.command}\` was not found on this Mac's PATH.`);
      const starts: PendingStarts = { count: 0, updates: new Map() };
      const env = { ...this.opts.env };
      if (cli) env.CLAUDE_CODE_EXECUTABLE = cli.path;
      if (this.opts.codex && isCodexLogin(agent)) env.CODEX_PATH = await this.codexPath();
      if (initialModel) env.CODEX_CONFIG = JSON.stringify({ ...JSON.parse(env.CODEX_CONFIG || '{}'), model: initialModel });
      const conn = await AcpConnection.open({
        agent, program, env, cwd, handlers: this.handlers(starts), spawn: this.opts.spawn,
        handshakeMs: this.opts.handshakeMs, version: this.opts.version,
      });
      this.starts.set(conn, starts);
      conn.onExit((reason) => {
        if (this.conns.get(key) === opening) this.conns.delete(key);
        this.exited(conn, reason);
      });
      return conn;
    })();
    this.connectionAgents.set(opening, agent);
    this.conns.set(key, opening);
    opening.catch(() => { if (this.conns.get(key) === opening) this.conns.delete(key); });
    return opening;
  }

  private connectionBusy(conn: AcpConnection): boolean {
    return !!this.starts.get(conn)?.count || [...this.runs.values()].some(r =>
      r.conn === conn && (isWorking(r) || r.pending.size > 0 || !!r.attaching));
  }

  private scheduleIdle(conn: AcpConnection | null): void {
    if (!conn || conn.ending || this.stopping) return;
    this.cancelIdle(conn);
    if ([...this.runs.values()].some(r => r.conn === conn && r.emit)) return;
    const timer = setTimeout(() => {
      this.idleTimers.delete(conn);
      if (this.connectionBusy(conn)) return;
      this.idleStops.add(conn);
      void conn.stop();
    }, this.opts.idleMs ?? IDLE_MS);
    timer.unref();
    this.idleTimers.set(conn, timer);
  }

  private cancelIdle(conn: AcpConnection | null): void {
    if (!conn) return;
    const t = this.idleTimers.get(conn);
    if (t) clearTimeout(t);
    this.idleTimers.delete(conn);
  }

  /** The process ended: its sessions' chats say so if it was mid-turn, and the next message starts it again. */
  private exited(conn: AcpConnection, reason: string): void {
    this.cancelIdle(conn);
    for (const run of this.runs.values()) {
      if (run.conn !== conn) continue;
      const busy = run.turn || run.pending.size > 0;
      this.terminals.releaseAll(run.record.sessionId);
      run.terminalRows.clear();
      if (this.bySession.get(run.record.sessionId) === run.record.id) this.bySession.delete(run.record.sessionId);
      for (const [itemId, p] of run.pending) this.expire(run, itemId, p);
      for (const u of run.mapper.close(run.state.items)) this.apply(run, u);
      for (const item of run.state.items) if (item.kind === 'tool' && (item.status === 'running' || item.status === 'waiting')) this.apply(run, { op: 'upsert', item: { ...item, status: 'failed' } });
      run.conn = null;
      run.turn = false;
      run.unprompted = false;
      this.stopQuiet(run);
      // The process that ran the session's tools server is gone: the next attach offers afresh.
      this.releaseTools(run);
      if (busy && !this.opts.records.get(run.record.id)?.manualStop) {
        this.notice(run, 'error', `${this.nameOf(run)} stopped unexpectedly (${reason}). Your next message starts it again.`);
        const loss = { kind: 'killed' as const, reason: `The connection to ${this.nameOf(run)} ended before it returned a result.`, at: this.now(), resetsAt: null };
        this.interruptions.set(run.record.id, loss);
        void this.opts.records.patch(run.record.id, { activePrompt: undefined, interruption: loss });
      }
      this.holdQueue(run);
      this.apply(run, { op: 'meta', patch: { turn: 'idle', owner: 'nobody' } });
      // A cleanly idled agent with session/load will replay these items on the next open.
      // Keep scope grants and card metadata. Resume-only agents need their in-memory history.
      if (this.idleStops.has(conn) && conn.canLoad && !busy && !run.emit && !this.interruptions.has(run.record.id)) {
        run.state = { ...run.state, items: [], plan: [] };
      }
    }
    this.pruneUnlisted();
    this.changed();
  }

  // ── What agents send ──────────────────────────────────────────────────────────────────

  private runOf(sessionId: string): Run {
    const id = this.bySession.get(sessionId);
    const run = id ? this.runs.get(id) : undefined;
    if (!run) throw new Error(`No session ${sessionId} here`);
    return run;
  }

  private handlers(starts: PendingStarts): ClientHandlers {
    return {
      update: (n) => {
        const id = this.bySession.get(n.sessionId);
        const run = id ? this.runs.get(id) : undefined;
        if (run) { this.onUpdate(run, n.update); return; }
        if (!starts.count) return;
        const list = starts.updates.get(n.sessionId) ?? [];
        if (list.length < 200) list.push(n.update);
        starts.updates.set(n.sessionId, list);
      },
      permission: (p, signal) => this.onPermission(p, signal),
      readTextFile: async (p) => {
        const run = this.runOf(p.sessionId);
        const real = await this.inScope(run, p.path, 'read');
        if (run.state.safety === 'strict' && isSecretPath(real, { cwd: run.root ?? run.record.cwd, home: await this.home() })) {
          throw new Error(`Strict does not let this session read ${real}: it looks like a key, a login or another project's .env file`);
        }
        return { content: await readText(real, p.line, p.limit) };
      },
      writeTextFile: async (p) => {
        const run = this.runOf(p.sessionId);
        if (run.project) throw new Error(ORCHESTRATOR_HANDS_OFF);
        const real = await this.inScope(run, p.path, 'write');
        await writeText(real, p.content);
        return {};
      },
      createTerminal: async (p) => {
        const run = this.runOf(p.sessionId);
        if (run.project) throw new Error(ORCHESTRATOR_HANDS_OFF);
        const cwd = await this.inScope(run, p.cwd ?? run.record.cwd, 'run a command in');
        const sandbox = run.state.safety === 'strict' ? await this.strictSandbox(run) : undefined;
        const terminalId = this.terminals.create({ sessionId: p.sessionId, command: p.command, args: p.args, env: p.env, cwd, outputByteLimit: p.outputByteLimit, sandbox });
        this.followTerminal(run, terminalId);
        return { terminalId };
      },
      terminalOutput: async (p) => this.terminals.output(p.sessionId, p.terminalId),
      waitForTerminalExit: (p) => this.terminals.waitForExit(p.sessionId, p.terminalId),
      killTerminal: async (p) => { this.terminals.kill(p.sessionId, p.terminalId); return {}; },
      releaseTerminal: async (p) => {
        this.terminals.release(p.sessionId, p.terminalId);
        const id = this.bySession.get(p.sessionId);
        if (id) this.runs.get(id)?.terminalRows.delete(p.terminalId);
        return {};
      },
    };
  }

  private onUpdate(run: Run, update: acp.SessionUpdate): void {
    if (childConfig(update) && ['config_option_update', 'usage_update', 'current_mode_update'].includes(update.sessionUpdate)) return;
    const kind = (update as { sessionUpdate: string }).sessionUpdate;
    if (kind === 'prompt_suggestions_update') {
      // The agent's guess at the owner's next message (unstable ACP; Claude Code's adapter sends
      // it to a client that advertises session.promptSuggestions). Only between turns.
      if (!isWorking(run)) this.apply(run, { op: 'meta', patch: { nextPrompt: suggestionText(update) } });
      return;
    }
    // Live output with no prompt open: the agent began a turn on its own. A replay (load) is not.
    if (!run.turn && run.attaching === null && run.conn && !run.conn.closed) {
      if (!run.unprompted && WORK_STARTS.has(kind)) this.beginUnprompted(run);
      if (run.unprompted) {
        // Claude Code's adapter reports a turn's result with the usage that carries its cost.
        if (kind === 'usage_update' && (update as { cost?: unknown }).cost != null) {
          this.onUsageUpdate(run, update as Extract<acp.SessionUpdate, { sessionUpdate: 'usage_update' }>);
          this.endUnprompted(run);
          return;
        }
        this.armQuiet(run);
      }
    }
    if (update.sessionUpdate === 'config_option_update') {
      const mode = update.configOptions.find(o => o.category === 'mode' && o.type === 'select');
      if (mode) run.modeConfigId = mode.id;
      const models = modelsOf(update.configOptions);
      if (models) run.modelConfigId = models.configId;
      const effortId = effortConfigOf(update.configOptions);
      if (effortId) run.effortConfigId = effortId;
      this.configModel(run, update.configOptions);
    }
    if (run.turn && update.sessionUpdate === 'agent_message_chunk' && this.now() >= (run.nextModelRead ?? 0) && !childConfig(update)) {
      run.nextModelRead = this.now() + 10_000;
      void this.refreshModel(run.record);
    }
    if (update.sessionUpdate === 'usage_update') {
      this.onUsageUpdate(run, update);
      return;
    }
    this.mapUpdate(run, update);
  }

  private onUsageUpdate(run: Run, update: Extract<acp.SessionUpdate, { sessionUpdate: 'usage_update' }>): void {
    const model = reported(update._meta?.['_claude/model']);
    const r = this.opts.records.get(run.record.id)!;
    if (model && (!run.turn || (r.lastPromptAt ?? 0) >= (r.modelSince ?? 0))) {
      void this.opts.records.patch(r.id, { activeModel: model, modelReportedAt: this.now(),
        effort: r.activeModel === model ? r.effort : r.configEffort });
      this.changed();
    }
    this.opts.onUsage?.({ sessionId: run.record.id, agent: run.record.agent, used: update.used, size: update.size, cost: update.cost ?? null, at: this.now() });
  }

  private mapUpdate(run: Run, update: acp.SessionUpdate): void {
    const { updates, patch: mapped, terminals } = run.mapper.apply(update, run.state.items, run.record.cwd);
    for (const u of updates) this.apply(run, u);
    // A Claude adapter's chat keeps the pair Agent canvas applied; the adapter's selector names it
    // another way ("opus" for claude-opus-5-5).
    let patch = mapped;
    if (patch && run.profile && (patch.models || patch.model !== undefined)) {
      patch = { ...patch };
      delete patch.models;
      delete patch.model;
      if (Object.keys(patch).length === 0) patch = null;
    }
    if (patch) {
      if (patch.mode !== undefined) run.modeReports++;
      this.apply(run, { op: 'meta', patch });
      if (patch.title) void this.opts.records.patch(run.record.id, { title: patch.title });
      if (patch.mode !== undefined || patch.models) this.remember(run);
    }
    for (const [terminalId, itemId] of terminals) {
      if (run.terminalRows.get(terminalId) === itemId) continue;
      run.terminalRows.set(terminalId, itemId);
      this.followTerminal(run, terminalId);
    }
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update' || patch?.title || patch?.models) this.changed();
  }

  /** A terminal embedded in a tool row streams its output into that row. */
  private followTerminal(run: Run, terminalId: string): void {
    const itemId = run.terminalRows.get(terminalId);
    if (!itemId) return;
    const followed = this.terminals.follow(terminalId,
      (chunk) => this.apply(run, { op: 'append', id: itemId, field: 'output', chunk }),
      (exit) => this.patch(run, itemId, { exitCode: exit.exitCode }));
    if (followed) {
      this.patch(run, itemId, { output: followed.output, ...(followed.exit ? { exitCode: followed.exit.exitCode } : {}) });
    }
  }

  private onPermission(p: acp.RequestPermissionRequest, signal: AbortSignal): Promise<acp.RequestPermissionResponse> {
    const id = this.bySession.get(p.sessionId);
    const run = id ? this.runs.get(id) : undefined;
    if (!run) return Promise.resolve({ outcome: { outcome: 'cancelled' } });
    // The tool call it is about gets (or refreshes) its row, waiting for the owner.
    this.onUpdate(run, { sessionUpdate: 'tool_call_update', ...p.toolCall });
    const tool = run.state.items.find((i) => i.kind === 'tool' && i.id === `tool-${p.toolCall.toolCallId}`);
    const itemId = `approval-${++this.seq}`;
    const asked = approvalItem(itemId, p, tool?.kind === 'tool' ? tool : undefined, this.nameOf(run), this.now(), run.record.cwd);
    // An orchestrator has no level (as on the native engines): its own tools run, and work that
    // changes files or runs commands is refused, so it hands that to a worker.
    if (run.project) {
      const refuse = ORCHESTRATOR_REFUSES.has(p.toolCall.kind ?? 'other');
      const option = refuse ? p.options.find(o => o.kind === 'reject_once') ?? p.options.find(o => o.kind === 'reject_always')
        : p.options.find(o => o.kind === 'allow_once') ?? p.options.find(o => o.kind === 'allow_always');
      if (option) {
        this.apply(run, { op: 'upsert', item: { ...asked.item, status: refuse ? 'denied' : 'allowed' } });
        return Promise.resolve({ outcome: { outcome: 'selected', optionId: option.optionId } });
      }
      if (refuse) return Promise.resolve({ outcome: { outcome: 'cancelled' } });
    }
    // Turbo: the owner chose no prompts for this session, so the agent's own allow option is given.
    if (run.state.safety === 'turbo' && asked.choices.allow !== null) {
      this.apply(run, { op: 'upsert', item: { ...asked.item, status: 'allowed' } });
      return Promise.resolve({ outcome: { outcome: 'selected', optionId: asked.choices.allow } });
    }
    // Strict: each action is reviewed, so nothing is allowed "always".
    const strict = run.state.safety === 'strict';
    const item = strict ? { ...asked.item, alwaysLabel: null } : asked.item;
    const choices = strict ? { ...asked.choices, always: null } : asked.choices;
    this.apply(run, { op: 'upsert', item });
    if (tool) this.patch(run, tool.id, { status: 'waiting' });
    return new Promise((resolve) => {
      run.pending.set(itemId, { kind: 'permission', toolItemId: tool?.id ?? null, choices, resolve: (a) => resolve(a as acp.RequestPermissionResponse) });
      signal.addEventListener('abort', () => {
        const pending = run.pending.get(itemId);
        if (pending) this.expire(run, itemId, pending);
      }, { once: true });
      this.changed(run);
    });
  }

  /** The real path of `p` when the session may use it: inside its folder, allowed before, or
      allowed now by the owner on an approval card. Throws when the owner says no. */
  private async inScope(run: Run, p: string, verb: 'read' | 'write' | 'run a command in'): Promise<string> {
    run.root ??= await fs.realpath(run.record.cwd).catch(() => path.resolve(run.record.cwd));
    const { real, inside } = await locate(run.root, p);
    if (inside) return real;
    // Strict keeps the session in its folder: nothing outside it is asked about, or remembered.
    if (run.state.safety === 'strict') {
      throw new Error(`Strict keeps this session in its folder ${run.root}: it cannot ${verb === 'run a command in' ? 'run a command in' : verb} ${real}`);
    }
    if (run.allowedOutside.has(real) || run.state.safety === 'turbo') return real;
    const itemId = `approval-${++this.seq}`;
    const what = verb === 'run a command in' ? 'a folder' : 'a file';
    this.apply(run, { op: 'upsert', item: {
      kind: 'approval', id: itemId, at: this.now(), toolItemId: null, title: `Allow ${this.nameOf(run)} to ${verb} ${what} outside the project folder?`,
      info: {kind:verb === 'read' ? 'read' : verb === 'write' ? 'edit' : 'other', cwd:run.record.cwd,
        target:real, writes:verb === 'write' ? [real] : undefined, trigger:'The resolved path is outside the project folder.',
        action:verb === 'run a command in' ? `Allow the agent to run a command in ${real}.` : undefined},
      detail: `${real}\n\nThe project folder is ${run.root}.`, alwaysLabel: 'this path, for this session', status: 'pending',
    } });
    const allowed = await new Promise<boolean>((resolve) => {
      run.pending.set(itemId, { kind: 'scope', toolItemId: null, choices: null, resolve: (a) => resolve(a === true) });
      this.changed(run);
    });
    this.changed(run);
    if (!allowed) throw new Error(`The owner did not allow ${verb === 'run a command in' ? 'running a command in' : verb === 'read' ? 'reading' : 'writing'} ${real}: it is outside the project folder ${run.root}`);
    return real;
  }

  private homeDir: string | null = null;
  private async home(): Promise<string> {
    this.homeDir ??= await fs.realpath(this.opts.home ?? os.homedir()).catch(() => this.opts.home ?? os.homedir());
    return this.homeDir;
  }

  /** The sandbox a Strict session's command runs in. When it cannot start, the chat says so and
      the command is not run: there is no falling back to running it unsandboxed. */
  private async strictSandbox(run: Run): Promise<PreparedSandbox> {
    try {
      return await (this.opts.sandbox ?? prepareSandbox)({ cwd: run.record.cwd, key: run.record.id });
    } catch (err) {
      this.notice(run, 'error', errText(err));
      throw err;
    }
  }

  // ── State helpers ─────────────────────────────────────────────────────────────────────

  private nameOf(run: Run): string {
    return this.opts.agents().find((a) => a.id === run.record.agent)?.name ?? run.record.agentName;
  }

  /** The configured agent a session runs with, by its local id. */
  agentFor(id: string): AcpAgentConfig | undefined {
    const agent = this.opts.records.get(id)?.agent;
    return agent === undefined ? undefined : this.opts.agents().find((a) => a.id === agent);
  }

  /** Check the actual offer, including Bypass hidden from the workflow-mode picker.
      Offline sessions negotiate on open, before the owner's change can be applied. */
  fullAccessProfile(id: string) {
    const agent = this.agentFor(id);
    const record = this.opts.records.get(id);
    const adapter = adapterPairs(agent);
    if (!agent || !record || !adapter) return undefined;
    const run = this.runs.get(id);
    const connection = run?.conn;
    const connected = connection && !connection.closed;
    let problem: string | undefined;
    if (connected) {
      if (!sameLaunch(connection.agent, agent)) problem = 'The connected profile changed.';
      else {
        try { permissionMode(adapter, 'turbo', run.permissionModes, run.state.mode); }
        catch { problem = 'This profile offers no Full access preset.'; }
      }
    }
    return { agent, adapter, session: record.sessionId, mode: record.mode, connected: !!connected, problem } as const;
  }

  private agentOf(run: Run): AcpAgentConfig | undefined {
    return this.opts.agents().find((a) => a.id === run.record.agent);
  }

  private apply(run: Run, u: ChatUpdate): void {
    if (u.op === 'meta' && u.patch.turn === 'idle' && run.state.acpSteering)
      u = { ...u, patch: { ...u.patch, acpSteering: false } };
    if (u.op === 'meta' && u.patch.turn === 'idle' && run.state.modeNext) {
      u = { ...u, patch: { ...u.patch, modeNext: null } };
    }
    if (u.op === 'meta' && u.patch.modes) run.permissionModes = u.patch.modes.map(m => m.id);
    if (u.op === 'meta' && u.patch.modes && isClaudeAdapter(run.conn?.agent ?? this.agentOf(run))) {
      u = { ...u, patch: { ...u.patch, modes: u.patch.modes.filter((m) => !CLAUDE_ADAPTER_HIDDEN_MODES.includes(m.id)) } };
    }
    applyEngineUpdate(run, u);
    // session/load emits historical user chunks with fresh local timestamps.
    // Recovery reads the complete state after attach, never these partial turns.
    if (!run.attaching) this.opts.onTaskUpdate?.(run.record.id, u, run.state, this.interruptions.has(run.record.id));
  }

  private patch(run: Run, id: string, fields: Record<string, unknown>, onlyFrom?: string): void {
    const item = run.state.items.find((i) => i.id === id);
    if (!item || (onlyFrom !== undefined && (item as { status?: string }).status !== onlyFrom)) return;
    this.apply(run, { op: 'upsert', item: { ...item, ...fields } as ChatItem });
  }

  private expire(run: Run, itemId: string, p: Pending): void {
    run.pending.delete(itemId);
    if (p.kind === 'ask') { p.ask?.onDismiss?.(); p.ask?.answer('deny'); }
    else p.resolve(p.kind === 'scope' ? false : { outcome: { outcome: 'cancelled' } });
    this.patch(run, itemId, { status: 'expired' }, 'pending');
    if (p.toolItemId) this.patch(run, p.toolItemId, { status: 'failed' }, 'waiting');
  }

  private notice(run: Run, level: 'info' | 'warn' | 'error', text: string): void {
    this.apply(run, { op: 'upsert', item: { kind: 'notice', id: `notice-${++this.seq}`, at: this.now(), level, text } });
  }
}
