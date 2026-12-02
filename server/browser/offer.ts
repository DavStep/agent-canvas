// What the browser desk hands each chat engine, so the sessions the app starts get the browser
// tools (docs/browser.md). The engines know nothing else of the browser: Claude takes in-process
// tools, Codex and ACP agents a stdio MCP server's command. The desk itself (desk.ts) decides what
// a call may do; an engine only carries the offer to its provider and shows the owner an approval
// card when the desk asks for one (ChatEngine.askOwner).
import type { McpToolSpec } from '../engines/claude/sdk.ts';

/** The session a tool call belongs to, as its engine knows it. */
export interface SessionRef {
  provider: 'claude' | 'codex' | 'acp';
  /** The provider's own session id (a Claude session id, a Codex thread id, an ACP record id) at
      the time of the call; null while a new session has none yet. */
  id(): string | null;
  /** The folder the session works in. */
  cwd: string;
}

/** A stdio MCP server one session's provider process starts. */
export interface StdioServer {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Stops serving this session; called when the engine lets the session go. Safe to call twice. */
  release(): void;
}

export interface SessionToolsOffer {
  /** In-process tools for a Claude work session: the server's name, its tools, and the ids of the
      ones that run without Claude Code asking (the desk gates those itself). Null: none. */
  claude(ref: SessionRef): { name: string; tools: McpToolSpec[]; allowed: string[] } | null;
  /** The MCP server for a Codex thread or an ACP session. Null: none. */
  stdio(ref: SessionRef): StdioServer | null;
}

/** What the desk asks the owner on an approval card in the session's chat. */
export interface OwnerAsk {
  info?: import('../../shared/approvalInfo.ts').ApprovalInfo;
  title: string;
  detail: string;
  /** What "Always allow" would cover ("this site, for this session"), or null to offer no such choice. */
  alwaysLabel: string | null;
}
