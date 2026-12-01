import { z } from 'zod';
import type { ProjectProfile } from './project.ts';
import { agentPrompt } from './prompt.ts';
import { CANVAS_TOOLS, type CanvasApi, type ToolResult } from './tools.ts';
import { UI_TOOLS } from '../agui/uiTools.ts';

/** The canvas agent's tools on Codex: the canvas's and the UI's (docs/agui.md). */
export const CODEX_AGENT_TOOLS = [...CANVAS_TOOLS, ...UI_TOOLS];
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
    developerInstructions: project?.prompt ?? agentPrompt(),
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
  // `approve` is null in Full access: the owner chose not to be asked.
  if (!tool.safe && approve && !await approve(`Allow ${tool.name}?`, JSON.stringify(args, null, 2))) {
    return { isError: true, text: 'The owner declined this action.' };
  }
  return tool.handler(api, args);
}
