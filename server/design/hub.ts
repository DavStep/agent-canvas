// The design server for each work session: in-process for Claude, through the socket hub for
// Codex and ACP (server/browser/mcp.ts), as the browser's. A call runs for the session's card and
// its working folder's project.
import { cardIdOf, McpSocketHub, mcpToolList, type McpServerInfo } from '../browser/mcp.ts';
import type { ClaudeServer, SessionRef, SessionToolsOffer, StdioServer } from '../browser/offer.ts';
import type { ToolResult } from '../browser/tools.ts';
import { DESIGN_SERVER, DESIGN_TOOLS, designToolId, SERVER_INSTRUCTIONS, type DesignHost } from './tools.ts';

const NOT_READY: ToolResult = { isError: true, text: 'This session is still starting: call the tool again in a moment.' };
let listed: unknown[] | null = null;
const INFO: McpServerInfo = { name: DESIGN_SERVER, title: 'Agent canvas project and design boards', instructions: SERVER_INSTRUCTIONS, tools: () => (listed ??= mcpToolList(DESIGN_TOOLS)) };

export class DesignMcpHub {
  private readonly sockets: McpSocketHub;
  constructor(private readonly host: DesignHost, version = '1') { this.sockets = new McpSocketHub(version); }

  async call(ref: SessionRef, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const id = ref.id();
    if (id === null || id === '') return NOT_READY;
    const tool = DESIGN_TOOLS.find(t => t.name === name);
    if (!tool) return { isError: true, text: `No tool named ${name}.` };
    try { return await tool.run(this.host, { cardId: cardIdOf(ref.provider, id), cwd: ref.cwd }, args); }
    catch (err) { return { isError: true, text: errorText(err) }; }
  }

  claude(ref: SessionRef): ClaudeServer {
    return {
      name: DESIGN_SERVER,
      tools: DESIGN_TOOLS.map(t => ({ name: t.name, description: t.description, shape: t.shape, readOnly: t.readOnly, handler: args => this.call(ref, t.name, args) })),
      // Edits are local, undoable and gated by the session's level here (DesignHost.mayEdit).
      allowed: DESIGN_TOOLS.map(t => designToolId(t.name)),
    };
  }

  stdio(ref: SessionRef): StdioServer { return this.sockets.stdio(ref, INFO, (r, name, args) => this.call(r, name, args)); }
  offer(): SessionToolsOffer { return { claude: ref => [this.claude(ref)], stdio: ref => [this.stdio(ref)] }; }
  close(): void { this.sockets.close(); }
}

/** A refusal as one readable line: a zod error lists its issues, not its JSON. */
function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'issues' in err && Array.isArray((err as { issues: unknown }).issues)) {
    return (err as { issues: { path: (string | number)[]; message: string }[] }).issues.map(i => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ');
  }
  return err instanceof Error ? err.message : String(err);
}
