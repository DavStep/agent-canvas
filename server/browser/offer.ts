// What the app's own MCP servers hand each chat engine, so the sessions the app starts get their
// tools (docs/browser.md): today the browser desk's `canvas_browser` and the design board's
// `canvas_design`, joined by combineOffers. The engines know nothing else of them: Claude takes
// in-process tools, Codex and ACP agents a stdio MCP server's command per server. Each server
// decides itself what a call may do (the browser's desk.ts); an engine only carries the offer to
// its provider and shows the owner an approval card when a server asks for one (ChatEngine.askOwner).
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

/** One in-process MCP server for a Claude work session. */
export interface ClaudeServer {
  name: string;
  tools: McpToolSpec[];
  /** The ids of the tools that run without Claude Code asking (the server gates those itself). */
  allowed: string[];
}

export interface SessionToolsOffer {
  /** In-process servers for a Claude work session; empty for none. */
  claude(ref: SessionRef): ClaudeServer[];
  /** The stdio MCP servers for a Codex thread or an ACP session; empty for none. */
  stdio(ref: SessionRef): StdioServer[];
}

/** Several offers as one: each session gets every server, in the order given. */
export function combineOffers(...offers: SessionToolsOffer[]): SessionToolsOffer {
  return {
    claude: (ref) => offers.flatMap((o) => o.claude(ref)),
    stdio: (ref) => {
      const servers: StdioServer[] = [];
      try {
        for (const offer of offers) servers.push(...offer.stdio(ref));
        return servers;
      } catch (error) {
        for (const server of servers) server.release();
        throw error;
      }
    },
  };
}

/** What the desk asks the owner on an approval card in the session's chat. */
export interface OwnerAsk {
  /** Internal only. Withdraw a timed-out card and distinguish dismissal from a decision. */
  signal?: AbortSignal;
  onDismiss?(): void;
  info?: import('../../shared/approvalInfo.ts').ApprovalInfo;
  title: string;
  detail: string;
  /** What "Always allow" would cover ("this site, for this session"), or null to offer no such choice. */
  alwaysLabel: string | null;
}
