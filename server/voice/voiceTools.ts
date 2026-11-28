// The realtime voice's tools are the canvas agent's own, mirrored: each CanvasTool (server/agent/
// tools.ts) becomes a realtime function with the same name, description and argument schema, and
// its call runs the same handler over the same CanvasApi (runVoiceTool). The stage's tools and
// the two silent ones are added. A tool that changes things (not `safe`: start_task, delete_zone,
// remove_image, ...) takes a `confirmed` flag and runs only once the page's write gate let it
// through (web/src/voice/consent.ts).
//
// Adapted from voicestage by snek-git, used with permission (prompt.py's TOOLS and its
// click-with-confirmed flow). See NOTICE.
import { z } from 'zod';
import type { VoiceTool } from '../../shared/voice.ts';
import type { CanvasApi, CanvasTool, ToolResult } from '../agent/tools.ts';
import { SILENT_TOOL_DEFS, STAGE_TOOLS } from './stageTools.ts';

const CONFIRMED = {
  type: 'boolean',
  description: 'True only after the owner said yes to exactly this, in their own words, after you asked. The first call without it tells you what to ask.',
};

/** A canvas tool as a realtime function. */
export function mirrorTool(tool: CanvasTool): VoiceTool {
  const schema = z.toJSONSchema(z.object(tool.shape)) as Record<string, unknown> & { properties?: Record<string, unknown> };
  // The realtime API takes plain JSON Schema objects; the draft marker is not needed.
  delete schema.$schema;
  const write = !tool.safe;
  if (write) schema.properties = { ...(schema.properties ?? {}), confirmed: CONFIRMED };
  return {
    type: 'function', name: tool.name, write,
    description: write ? `${tool.description} This changes things: ask the owner first and wait for their yes.` : tool.description,
    parameters: schema,
  };
}

/** Every tool of a realtime call: the canvas tools, the stage, wait_for_user and end_call. */
export function voiceTools(canvasTools: CanvasTool[]): VoiceTool[] {
  return [
    ...SILENT_TOOL_DEFS.map((t): VoiceTool => ({ type: 'function', name: t.name, description: t.description, parameters: { type: 'object', properties: {} }, write: false })),
    ...STAGE_TOOLS.map(mirrorTool),
    ...canvasTools.map(mirrorTool),
  ];
}

/** Runs a mirrored canvas tool for the realtime voice. A tool that changes things runs only when
    the page's gate confirmed it; `confirmed` is never passed on to the handler. */
export async function runVoiceTool(tools: CanvasTool[], api: CanvasApi, name: string, args: Record<string, unknown>, confirmed: boolean): Promise<ToolResult> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { text: `Unknown tool ${name}.`, isError: true };
  const { confirmed: _ignored, ...rest } = args;
  if (!tool.safe && !confirmed) {
    return { text: `${name} changes things. Say exactly what it will do, ask the owner to confirm, and wait for their yes. Then call it again with confirmed true.`, isError: true };
  }
  return tool.handler(api, rest);
}

/** Asks the owner (on a call) before a tool that changes things; resolves null to go ahead, or
    with why not. Resolves null at once when no call is on. */
export type VoiceGate = (tool: string, args: Record<string, unknown>) => Promise<string | null>;

/** The canvas agent's tools during a call in speech mode: those that change things wait for the
    owner's spoken or clicked yes (the page asks). Outside a call the gate lets everything by, so
    the tools follow the chat's permission mode as before. */
export function gatedTools(tools: CanvasTool[], gate: VoiceGate | undefined): CanvasTool[] {
  if (!gate) return tools;
  return tools.map((t) => (t.safe ? t : {
    ...t,
    handler: async (api, args) => {
      const refused = await gate(t.name, args);
      if (refused !== null) return { text: refused, isError: true };
      return t.handler(api, args);
    },
  }));
}
