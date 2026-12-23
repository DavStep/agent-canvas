import { z } from 'zod';
import type { ProjectProfile } from './project.ts';
import { agentPrompt } from './prompt.ts';
import { CANVAS_TOOLS, outsideStatusTurn, type CanvasApi, type ToolResult } from './tools.ts';
import { UI_TOOLS } from '../agui/uiTools.ts';

/** The canvas agent's tools on Codex: the canvas's and the UI's (docs/agui.md). */
export const CODEX_AGENT_TOOLS = outsideStatusTurn([...CANVAS_TOOLS, ...UI_TOOLS]);
import type { DynamicToolCallParams } from '../engines/codex/protocol/v2/DynamicToolCallParams.ts';

export interface CodexCanvasAgent {
  cwd: string;
  loginCwd?: string;
  api: CanvasApi;
  projectFor?(id: string): ProjectProfile | undefined;
  auth: { command: string; args: string[] };
}

export function codexAgentOptions(agent: CodexCanvasAgent | undefined, cwd: string, start: boolean, project?: ProjectProfile) {
  if (!agent || (!project && cwd !== agent.cwd && cwd !== agent.loginCwd)) return {};
  const apiKey = project ? project.connection === 'codex-api' : cwd === agent.cwd;
  return {
    ...(apiKey ? { modelProvider: 'canvas_openai' } : { modelProvider: 'openai' }),
    ...(project && start ? { environments: [], selectedCapabilityRoots: [] } : {}),
    config: {
      ...(project ? {
        'features.shell_tool': false, 'features.unified_exec': false,
        'features.multi_agent': false, 'features.multi_agent_v2': false,
        'features.apps': false, 'features.plugins': false, 'features.computer_use': false,
        'features.browser_use': false, 'features.view_image': false,
        'features.code_mode': false, 'features.code_mode_only': false,
        'features.skill_mcp_dependency_install': false, web_search: 'disabled',
      } : {}),
      ...(apiKey && { 'model_providers.canvas_openai': {
        name: 'OpenAI API', base_url: 'https://api.openai.com/v1', wire_api: 'responses', auth: agent.auth,
      } }),
    },
    // thread/resume refreshes instructions but has no dynamicTools field. Older orchestrators
    // can use their original string-id schema to prepare the same review.
    developerInstructions: !start && project?.tools.some(t => t.name === 'request_full_access')
      ? project.prompt + '\nIf request_full_access is absent from your older tool list, prepare that review with set_safety using level "turbo" and id equal to "review:" followed by the JSON array of selected chat ids. This only requests review.'
      : project?.prompt ?? agentPrompt(),
    ...(start ? { dynamicTools: (project?.tools ?? CODEX_AGENT_TOOLS).map(tool => ({
      type: 'function', name: tool.name, description: tool.description, inputSchema: z.toJSONSchema(z.object(tool.shape)),
    })) } : {}),
  };
}

export async function callCanvasTool(
  api: CanvasApi, params: DynamicToolCallParams, approve: ((title: string, detail: string) => Promise<boolean>) | null, tools = CODEX_AGENT_TOOLS,
): Promise<ToolResult> {
  const tool = tools.find(t => t.name === params.tool);
  const args = params.arguments;
  if (!tool || params.namespace || !args || typeof args !== 'object' || Array.isArray(args)) {
    return { isError: true, text: 'Unknown canvas tool or invalid arguments.' };
  }
  const thread = api.canvasThread?.();
  if (thread && api.background?.relay?.statusOnly(thread) && tool.name !== 'resolve_routing_status')
    return { isError: true, text: 'Only resolve_routing_status is available for a status check.' };
  if (tool.name === 'set_safety' && args.level === 'turbo' && typeof args.id === 'string' && args.id.startsWith('review:')) {
    const review = tools.find(t => t.name === 'request_full_access');
    if (review) {
      let ids: unknown;
      try { ids = JSON.parse(args.id.slice('review:'.length)); }
      catch { return { isError: true, text: 'Expected a JSON array of worker chat ids.' }; }
      return review.handler(api, { ids });
    }
  }
  const incoming = tool.incomingLaunch?.(api, 'codex:' + params.threadId, args);
  if (incoming) return incoming;
  // `approve` is null in Full access: the owner chose not to be asked.
  if (!tool.safe && approve && !await approve(`Allow ${tool.name}?`, JSON.stringify(args, null, 2))) {
    return { isError: true, text: 'The owner declined this action.' };
  }
  return tool.handler(api, args);
}
