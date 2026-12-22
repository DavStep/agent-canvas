// A session's safety level: Strict (review each action, commands sandboxed, no network), Auto
// or Turbo (no prompts, for trusted repos). The permissions picker always presents these three levels.
// Pure, shared by the main process and the page: no `node:` imports.
import type { SessionProvider } from './chat.ts';

export type SafetyLevel = 'strict' | 'auto' | 'turbo';
export const SAFETY_LEVELS: readonly SafetyLevel[] = ['strict', 'auto', 'turbo'];
export const DEFAULT_SAFETY: SafetyLevel = 'auto';
export const SAFETY_LABEL: Record<SafetyLevel, string> = { strict: 'Strict', auto: 'Auto', turbo: 'Turbo' };
export const isSafetyLevel = (v: unknown): v is SafetyLevel => v === 'strict' || v === 'auto' || v === 'turbo';

const RANK: Record<SafetyLevel, number> = { strict: 0, auto: 1, turbo: 2 };
/** Whether going from `from` to `to` removes protection. Lowering is anything else. */
export const raises = (from: SafetyLevel, to: SafetyLevel): boolean => RANK[to] > RANK[from];

/** Who asks for a level: the owner (a click in the app), or anything else (the canvas agent, an
    orchestrator, a scheduled run, a workflow, a comment). */
export type SafetyActor = 'owner' | 'agent';

/** The most a level asked for by anything but the owner is honoured: Auto. */
export const capForAgent = (requested: SafetyLevel | null | undefined): SafetyLevel => (requested === 'strict' ? 'strict' : 'auto');

// ── Levels and provider modes ──────────────────────────────────────────────────────────────

/** The modes each level permits, the level's own first. ACP agents name their own modes, which
    Agent canvas cannot rank, so every mode of theirs fits every level. */
const MODES: Record<'claude' | 'codex', Record<SafetyLevel, readonly string[]>> = {
  claude: {
    strict: ['default', 'plan'],
    auto: ['auto', 'default', 'acceptEdits', 'plan'],
    turbo: ['bypassPermissions'],
  },
  codex: {
    strict: ['auto', 'read-only'],
    auto: ['auto', 'read-only'],
    turbo: ['full-access'],
  },
};

/** The modes that remove every prompt (and, for Codex, the sandbox): Turbo's. */
export const isTurboMode = (provider: SessionProvider, mode: string | null | undefined): boolean =>
  provider !== 'acp' && mode != null && MODES[provider].turbo.includes(mode);

/** The Permissions picker and inline owner review share the same names and legacy modes. */
export const permissionLabels: Record<SafetyLevel, string> = { strict: 'Strict', auto: 'Auto', turbo: 'Full access' };
export const projectApprovalHint = 'Sending work to another project always needs your approval.';
export const permissionOptions = SAFETY_LEVELS.map(id => ({ id, label: permissionLabels[id] }));

export function permissionSelection(provider: SessionProvider, level: SafetyLevel, mode: string | null,
  adapter?: 'claude' | 'codex' | null, modeLabel?: string) {
  const inherited = level !== 'turbo' && (isTurboMode(provider, mode)
    || (adapter === 'claude' && mode === 'bypassPermissions') || (adapter === 'codex' && (mode === 'agent-full-access' || mode === 'full-access')));
  const value = inherited ? 'turbo' : level;
  const detail = (provider !== 'acp' || adapter) && (mode === 'plan' || mode === 'read-only') ? modeLabel : undefined;
  const name = permissionLabels[value];
  return { value, inherited, display: detail && value !== 'turbo' ? `${name} (${detail})` : name };
}

/** Whether `mode` fits `level`. `own`: the mode the provider's own configuration starts in (for
    Codex, the owner's config.toml), which is always part of Auto: Auto is "as the provider is
    set up", also when the owner set it up without a sandbox. */
export function modeAllowed(provider: SessionProvider, level: SafetyLevel, mode: string, own?: string | null): boolean {
  if (provider === 'acp') return true;
  if (level === 'auto' && own != null && mode === own) return true;
  return MODES[provider][level].includes(mode);
}

/** The mode a session runs in at `level`: the current one when it fits, else the level's own.
    null: nothing to change (an ACP agent, or no mode known and the level is Auto, whose mode
    is the provider's default). */
export function modeFor(provider: SessionProvider, level: SafetyLevel, current: string | null, own?: string | null): string | null {
  if (provider === 'acp') return current;
  if (current !== null && modeAllowed(provider, level, current, own)) return current;
  if (level === 'auto' && current === null) return null;
  return MODES[provider][level][0]!;
}

/** The level a mode belongs to when no level was ever picked: how sessions from before levels
    are read. Bypass and Full access are Turbo (unless Full access is simply the owner's Codex
    config); everything else is Auto. Strict is never read from a mode: it is more than one. */
export function levelOfMode(provider: SessionProvider, mode: string | null | undefined, own?: string | null): SafetyLevel {
  if (mode == null || provider === 'acp') return 'auto';
  if (own != null && mode === own) return 'auto';
  return isTurboMode(provider, mode) ? 'turbo' : 'auto';
}

/** The level a session is at after `mode` is picked at `level`: unchanged when the mode fits,
    else the mode's own level. */
export function levelForMode(provider: SessionProvider, level: SafetyLevel, mode: string, own?: string | null): SafetyLevel {
  return modeAllowed(provider, level, mode, own) ? level : levelOfMode(provider, mode, own);
}

/** A session's level: the one saved for it, else read from its saved mode. */
export function levelOf(provider: SessionProvider, saved: { safety?: SafetyLevel | null; mode?: string | null }, own?: string | null): SafetyLevel {
  return saved.safety ?? levelOfMode(provider, saved.mode, own);
}

// ── Starting and changing ─────────────────────────────────────────────────────────────────

export interface StartAsk { provider: SessionProvider; safety?: SafetyLevel | null; mode: string | null }
export interface StartAnswer {
  safety: SafetyLevel;
  mode: string | null;
  /** Set when the request was for more than its actor may have: what was asked for. */
  capped: SafetyLevel | null;
}

/** The level and mode a new session really starts with. The owner gets what they picked; anyone
    else gets at most Auto, and a mode that belongs to Turbo is replaced by the provider's default. */
export function resolveStart(ask: StartAsk, by: SafetyActor, own?: string | null): StartAnswer {
  // Only an explicit owner level can grant Full access on a new launch. Legacy
  // sessions are still interpreted by levelOf when they reopen.
  const asked = ask.safety ?? (by === 'owner' ? DEFAULT_SAFETY : levelOfMode(ask.provider, ask.mode, own));
  // A saved legacy mode can describe the CLI config. A new Auto request must never
  // reapply unrestricted config, even if a stale client sent that mode explicitly.
  if (by === 'owner') return { safety: asked, mode: modeFor(ask.provider, asked, ask.mode), capped: null };
  const safety = capForAgent(asked);
  // An agent may not lean on the owner's provider config either way: its explicit request for a
  // Turbo mode is dropped (the provider's default applies), whatever that mode's standing.
  const mode = isTurboMode(ask.provider, ask.mode) ? null : ask.mode;
  return { safety, mode: modeFor(ask.provider, safety, mode, null), capped: asked === 'turbo' || mode !== ask.mode ? 'turbo' : null };
}

export const RAISE_REFUSED = 'Only the owner can raise a session’s safety level, with their own click in Agent canvas.';

/** Whether `by` may move a session from `from` to `to`: the owner always, anyone else only to lower. */
export function mayChange(from: SafetyLevel, to: SafetyLevel, by: SafetyActor): boolean {
  return by === 'owner' || !raises(from, to);
}

// ── The truth per provider ─────────────────────────────────────────────────────────────────

export interface SafetyPoint {
  /** true: enforced; false: not enforced, or removed. */
  held: boolean;
  text: string;
}
export interface SafetyTruth {
  /** One sentence for the picker. */
  summary: string;
  points: SafetyPoint[];
  /** The mechanism, in the provider's own terms (mode, flags, sandbox). */
  mechanism: string;
}

const held = (text: string): SafetyPoint => ({ held: true, text });
const open = (text: string): SafetyPoint => ({ held: false, text });

const CLAUDE_MODE_WORDS: Record<string, string> = {
  auto: 'Claude decides when to ask: a classifier approves routine work and stops for what looks risky',
  default: 'Claude asks before edits, web requests and commands that change something',
  acceptEdits: 'Claude edits files in this folder without asking, and asks before other commands',
  plan: 'Claude reads and plans, and does not edit',
  bypassPermissions: 'Claude never asks',
};

/** What a level really does for a provider, and what it does not. `mode`: the session's mode,
    when known; `own`: the provider's configured default mode; `agent`: the ACP agent's name. */
export function safetyTruth(provider: SessionProvider, level: SafetyLevel, ctx: { mode?: string | null; own?: string | null; agent?: string } = {}): SafetyTruth {
  const mode = ctx.mode ?? null;
  if (provider === 'claude') {
    if (level === 'strict') return {
      summary: 'Claude asks before anything that changes something, and its commands run in a sandbox with no network.',
      points: [
        held('Every edit, web request and command that changes something waits for your answer.'),
        open('Read-only commands (git status, ls, cat) and reads inside this folder run without asking; they still run inside the sandbox.'),
        held('Commands can write only in this folder and a temp folder.'),
        held('Commands cannot read keys, keychains or cloud logins, or .env files under your home folder (this session’s own included).'),
        held('Commands have no network.'),
        held('If the sandbox cannot start, the session stops rather than run without it.'),
        open('Claude’s own file and web tools are not sandboxed: the approval you give each time is what covers them.'),
        open('MCP servers and hooks run outside the sandbox.'),
      ],
      mechanism: `Permission mode ${mode === 'plan' ? 'plan' : 'default'} (Ask) with Claude Code’s own sandbox (Seatbelt): sandbox.enabled, failIfUnavailable, allowUnsandboxedCommands off, no allowed domains (strictAllowlist), denyRead for secrets.`,
    };
    if (level === 'turbo') return {
      summary: 'Claude runs commands and edits files without a sandbox. ' + projectApprovalHint,
      points: [
        open('Commands, edits outside this folder and network access can proceed without asking.'),
        held(projectApprovalHint),
        open('No sandbox: commands run with your full access.'),
        held('Questions Claude puts to you still wait for your answer.'),
      ],
      mechanism: 'Permission mode bypassPermissions (allowDangerouslySkipPermissions); no sandbox.',
    };
    const m = mode !== null && mode in CLAUDE_MODE_WORDS && mode !== 'bypassPermissions' ? mode : 'auto';
    return {
      summary: `${CLAUDE_MODE_WORDS[m]}.`,
      points: [
        held(m === 'auto' ? 'Routine work runs; what the classifier finds risky waits for you.' : `${CLAUDE_MODE_WORDS[m]}.`),
        open('No sandbox: an approved command runs with your full access.'),
      ],
      mechanism: `Permission mode ${m}; no sandbox.`,
    };
  }
  if (provider === 'codex') {
    if (level === 'strict') return {
      summary: 'Codex asks before any command it does not know to be harmless, and commands run in its sandbox with no network.',
      points: [
        held('Commands outside Codex’s short list of harmless ones wait for your answer.'),
        held(mode === 'read-only' ? 'Commands cannot write anywhere.' : 'Commands can write only in this folder and the temp folders; .git is read-only, so a commit asks first.'),
        held('Commands cannot read keys, keychains or cloud logins, or .env files under your home folder (this session’s own included).'),
        held('Commands have no network.'),
        held('If the sandbox cannot be applied, Codex refuses the command rather than run it unsandboxed.'),
        open('Codex’s web search and MCP servers are not covered by the sandbox.'),
      ],
      mechanism: `Approval policy untrusted with Codex’s own sandbox (Seatbelt) through a per-session permissions profile (agent-canvas-strict${mode === 'read-only' ? '-read' : ''}, extends ${mode === 'read-only' ? ':read-only' : ':workspace'}; network off; deny-read for secrets).`,
    };
    if (level === 'turbo') return {
      summary: 'Codex runs commands and edits files without a sandbox. ' + projectApprovalHint,
      points: [
        open('Routine commands and edits can proceed without asking.'),
        held(projectApprovalHint),
        open('No sandbox: commands run with your full access, network included.'),
      ],
      mechanism: 'Approval policy never, sandbox danger-full-access.',
    };
    if (mode === 'full-access' && ctx.own === 'full-access') return {
      summary: 'Auto follows your Codex config, which gives full access. ' + projectApprovalHint,
      points: [
        open('Your Codex config (config.toml) sets sandbox_mode = "danger-full-access": no sandbox. Provider approval rules still apply.'),
        held('Strict overrides that for this session; Agent canvas does not change your Codex config.'),
      ],
      mechanism: 'No preset is sent: your Codex config applies as written (danger-full-access).',
    };
    if (mode === 'read-only') return {
      summary: 'Codex reads and answers; it asks before changing anything.',
      points: [held('Commands cannot write or use the network without asking.'), open('Commands can read any file you can.')],
      mechanism: 'Approval policy on-request, sandbox read-only.',
    };
    return {
      summary: 'Codex works in this folder and asks before reaching outside it or the network.',
      points: [
        held('Commands write only in this folder and the temp folders; no network without asking.'),
        open('Commands can read any file you can, keys included.'),
      ],
      mechanism: mode === null ? 'No preset is sent: your Codex config applies as written.' : 'Approval policy on-request, sandbox workspace-write (network off).',
    };
  }
  const agent = ctx.agent ?? 'This agent';
  if (level === 'strict') return {
    summary: `Every request ${agent} makes waits for you; what it runs through Agent canvas is sandboxed. Its own tools are not enforced.`,
    points: [
      held('Each permission request waits for your answer; “Always allow” is not offered.'),
      held('Commands it runs through Agent canvas run in the macOS sandbox: writes stay in this folder and a temp folder, no secrets, no network.'),
      held('Files it reads or writes through Agent canvas stay in this folder; secrets are refused.'),
      held('If the sandbox cannot start, the command is not run.'),
      open(`Not enforced for this agent: whatever ${agent} does with its own built-in tools, inside its own process. Agent canvas cannot review or sandbox those.`),
    ],
    mechanism: 'ACP: session/request_permission always shown; terminal/create wrapped in sandbox-exec (Agent canvas profile); fs/* confined to the session folder.',
  };
  if (level === 'turbo') return {
    summary: `Agent canvas approves ${agent}’s routine requests without asking. ` + projectApprovalHint,
    points: [
      open('Routine permission requests are approved automatically.'),
      held(projectApprovalHint),
      open('Commands it runs through Agent canvas are not sandboxed.'),
      open(`${agent}’s own modes and built-in tools are its own; Agent canvas does not change them.`),
    ],
    mechanism: 'ACP: session/request_permission answered with the agent’s allow option; no sandbox.',
  };
  return {
    summary: `${agent} asks when it chooses to; Agent canvas shows you each request.`,
    points: [
      held('Each permission request the agent sends waits for your answer.'),
      held('Files and commands it asks Agent canvas for stay in this folder unless you allow more.'),
      open(`Not enforced for this agent: when it asks is ${agent}’s own decision, and its built-in tools run in its own process.`),
    ],
    mechanism: 'ACP: session/request_permission shown; no sandbox.',
  };
}
