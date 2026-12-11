// The browser tools as an MCP server, and how each provider reaches it (offer.ts). The socket
// plumbing (McpSocketHub, serveMcp, mcpToolList) serves the app's other servers too:
// - Claude takes the tools in-process (the Agent SDK's own MCP server), as the canvas agent does.
// - Codex and ACP agents start a stdio MCP server. Theirs is `/usr/bin/nc -U <socket>`: a pipe
//   to a Unix socket this app listens on, one per session, in a folder only the owner can read.
//   The socket's path is the session's identity, so nothing is bundled to run and no token goes
//   on a command line. The MCP conversation itself (JSON-RPC, one message per line) is answered
//   here, in the app.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { z } from 'zod';
import { acpCardId } from '../../shared/acp.ts';
import { BROWSER_SERVER, browserToolId } from '../../shared/browser.ts';
import type { BrowserDesk, SessionKey } from './desk.ts';
import type { ClaudeServer, SessionRef, SessionToolsOffer, StdioServer } from './offer.ts';
import { BROWSER_TOOLS, SERVER_INSTRUCTIONS, type ToolResult } from './tools.ts';

const PROTOCOL = '2025-06-18';
const MAX_LINE = 4 * 1024 * 1024;
export const NC = '/usr/bin/nc';

/** The card a provider's own session id belongs to. */
export function cardIdOf(provider: SessionRef['provider'], id: string): string {
  return provider === 'codex' ? `codex:${id}` : provider === 'acp' ? acpCardId(id) : id;
}

const keyOf = (ref: SessionRef): SessionKey | null => {
  const id = ref.id();
  return id === null || id === '' ? null : { provider: ref.provider, cardId: cardIdOf(ref.provider, id), cwd: ref.cwd };
};

const NOT_READY: ToolResult = { isError: true, text: 'This session is still starting: call the tool again in a moment.' };

/** A tool as an MCP server lists it. `openWorld`: it reaches beyond the app (a web page). */
export interface ListedTool { name: string; description: string; shape: z.ZodRawShape; readOnly: boolean; openWorld?: boolean }

/** The tools/list entries for some tool definitions: their JSON schemas and hints. */
export function mcpToolList(tools: readonly ListedTool[]): unknown[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: z.toJSONSchema(z.object(t.shape)),
    annotations: { readOnlyHint: t.readOnly, openWorldHint: t.openWorld === true },
  }));
}

/** tools/list, once: the schemas never change while the app runs. */
let listed: unknown[] | null = null;
function toolList(): unknown[] {
  listed ??= mcpToolList(BROWSER_TOOLS.map((t) => ({ ...t, openWorld: t.name === 'browser_open' })));
  return listed;
}

type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };

/** What an MCP server served here says about itself, and the tools it lists. */
export interface McpServerInfo { name: string; title: string; instructions?: string; tools(): unknown[] }
const BROWSER_INFO: McpServerInfo = { name: BROWSER_SERVER, title: 'Agent canvas browser', instructions: SERVER_INSTRUCTIONS, tools: toolList };

/** Answers one MCP client on a stream until it closes. `call` runs a tool for the stream's session. */
export function serveMcp(stream: Duplex, call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>, version = '1', info: McpServerInfo = BROWSER_INFO): void {
  let buffer = '';
  const send = (message: unknown): void => { if (!stream.destroyed && stream.writable) stream.write(`${JSON.stringify(message)}\n`); };
  const answer = (id: Rpc['id'], result: unknown): void => send({ jsonrpc: '2.0', id, result });
  const refuse = (id: Rpc['id'], code: number, message: string): void => send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  const handle = async (m: Rpc): Promise<void> => {
    if (typeof m.method !== 'string') return;               // a response to nothing we asked
    if (m.id === undefined || m.id === null) return;        // a notification
    switch (m.method) {
      case 'initialize':
        answer(m.id, {
          protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: info.name, title: info.title, version },
          ...(info.instructions !== undefined && { instructions: info.instructions }),
        });
        return;
      case 'ping': answer(m.id, {}); return;
      case 'tools/list': answer(m.id, { tools: info.tools() }); return;
      case 'resources/list': answer(m.id, { resources: [] }); return;
      case 'resources/templates/list': answer(m.id, { resourceTemplates: [] }); return;
      case 'prompts/list': answer(m.id, { prompts: [] }); return;
      case 'tools/call': {
        const name = m.params?.name;
        const args = m.params?.arguments;
        if (typeof name !== 'string') { refuse(m.id, -32602, 'tools/call needs a tool name'); return; }
        const r = await call(name, args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {})
          .catch((err: unknown): ToolResult => ({ isError: true, text: err instanceof Error ? err.message : String(err) }));
        const images = (r.images ?? []).map((i) => ({ type: 'image', data: i.data, mimeType: i.mimeType }));
        answer(m.id, { content: [{ type: 'text', text: r.text }, ...images], isError: r.isError });
        return;
      }
      default: refuse(m.id, -32601, `Method not found: ${m.method}`);
    }
  };

  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    if (buffer.length > MAX_LINE) { stream.destroy(); return; }
    for (let at = buffer.indexOf('\n'); at !== -1; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line === '') continue;
      let m: Rpc;
      try { m = JSON.parse(line) as Rpc; } catch { refuse(null, -32700, 'Parse error'); continue; }
      void handle(m).catch(() => {});
    }
  });
  stream.on('error', () => { stream.destroy(); });
}

/** Unix sockets that Codex threads and ACP sessions reach one of the app's MCP servers through:
    one per session, in a folder only the owner can read, gone when the session lets go. */
export class McpSocketHub {
  private dir: string | null = null;
  private readonly servers = new Set<net.Server>();

  constructor(private readonly version = '1') {}

  /** A folder for the sockets: under the temp folder (a socket path must be short), owner-only. */
  private folder(): string {
    this.dir ??= mkdtempSync(path.join(os.tmpdir(), 'acb-'));
    return this.dir;
  }

  /** A socket for one session, serving `info`'s tools through `call`, and the command that pipes to it. */
  stdio(ref: SessionRef, info: McpServerInfo, call: (ref: SessionRef, name: string, args: Record<string, unknown>) => Promise<ToolResult>): StdioServer {
    const file = path.join(this.folder(), `${randomBytes(8).toString('hex')}.sock`);
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      serveMcp(socket, (name, args) => call(ref, name, args), this.version, info);
    });
    server.on('error', () => {});
    server.listen(file);
    this.servers.add(server);
    let released = false;
    return {
      name: info.name, command: NC, args: ['-U', file], env: {},
      release: () => {
        if (released) return;
        released = true;
        this.servers.delete(server);
        for (const s of sockets) s.destroy();
        server.close();
        rmSync(file, { force: true });
      },
    };
  }

  close(): void {
    for (const server of this.servers) server.close();
    this.servers.clear();
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
    this.dir = null;
  }
}

/** The browser's server: in-process for Claude, through the socket hub for Codex and ACP. */
export class BrowserMcpHub {
  private readonly sockets: McpSocketHub;

  constructor(private readonly desk: BrowserDesk, version = '1') {
    this.sockets = new McpSocketHub(version);
  }

  /** A tool call for the session, once it has an id. */
  private call(ref: SessionRef, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const key = keyOf(ref);
    return key ? this.desk.call(key, name, args) : Promise.resolve(NOT_READY);
  }

  /** In-process tools for a Claude session. */
  claude(ref: SessionRef): ClaudeServer {
    return {
      name: BROWSER_SERVER,
      tools: BROWSER_TOOLS.map((t) => ({
        name: t.name, description: t.description, shape: t.shape, readOnly: t.readOnly,
        handler: (args) => this.call(ref, t.name, args),
      })),
      allowed: BROWSER_TOOLS.filter((t) => t.preAllowed).map((t) => browserToolId(t.name)),
    };
  }

  /** A socket for one Codex thread or ACP session, and the command that pipes to it. */
  stdio(ref: SessionRef): StdioServer {
    return this.sockets.stdio(ref, BROWSER_INFO, (r, name, args) => this.call(r, name, args));
  }

  /** What the engines are given. */
  offer(): SessionToolsOffer {
    return { claude: (ref) => [this.claude(ref)], stdio: (ref) => [this.stdio(ref)] };
  }

  close(): void {
    this.sockets.close();
  }
}
