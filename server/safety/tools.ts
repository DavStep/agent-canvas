// The agents' side of safety levels: one tool that lowers a session's level, and the words an
// agent is told when it asked for more than it may have. Agents never raise a level: the desk
// (desk.ts) refuses, and says that the owner's own click is needed.
import { z } from 'zod';
import type { SessionProvider } from '../../shared/chat.ts';
import { resolveStart, SAFETY_LABEL, type SafetyLevel } from '../../shared/safety.ts';
import type { CanvasTool, ToolResult } from '../agent/tools.ts';

export const safetyArg = z.enum(['strict', 'auto', 'turbo']).optional().describe(
  'The safety level to start at: "strict" (every action is reviewed by the owner; commands are sandboxed, with no network) or "auto" (the default). "turbo" (no prompts) is never given to a session an agent starts: it is started in Auto, and only the owner can turn Turbo on, in the app.');

/** What a session an agent starts really gets, and what to tell the agent when that is less
    than it asked for (a Turbo level, or a mode that belongs to Turbo). */
export function agentStart(provider: SessionProvider, safety: SafetyLevel | undefined, mode: string | null): { safety?: SafetyLevel; mode: string | null; note: string } {
  const answer = resolveStart({ provider, safety, mode }, 'agent');
  return {
    // Auto goes unsaid, as before levels: the session is then read as any other.
    ...(answer.safety !== 'auto' || safety !== undefined ? { safety: answer.safety } : {}),
    mode: answer.mode,
    note: answer.capped ? ` It starts in ${SAFETY_LABEL[answer.safety]}, not Turbo: only the owner can turn Turbo on, with their own click in Agent canvas.` : '',
  };
}

type Define = <S extends z.ZodRawShape>(def: {
  name: string; description: string; shape: S; safe: boolean; readOnly?: boolean;
  handler(api: any, args: z.infer<z.ZodObject<S>>): Promise<ToolResult>;
}) => CanvasTool;

/** `set_safety`: lowers a session's level. `run` carries it out as an agent (desk.change), so a
    raise comes back as an error that says who can do it. */
export function safetyTools(define: Define, run: (api: any, id: string, level: SafetyLevel) => Promise<SafetyLevel>): CanvasTool[] {
  return [define({
    name: 'set_safety',
    description: 'Lowers a session’s safety level: "strict" (the owner reviews every action; commands are sandboxed, with no network) or, from Turbo, "auto". Use it when the owner asks to make a session safer. You cannot raise a level: Turbo, and going from Strict back to Auto, need the owner’s own click in Agent canvas. Project orchestrators can use request_full_access to prepare one owner review for existing chats. Takes effect at once for what the session asks next (for Claude, the sandbox starts with its next message).',
    shape: { id: z.string().describe('The session id'), level: z.enum(['strict', 'auto', 'turbo']) },
    safe: true,
    handler: async (api, { id, level }) => {
      const now = await run(api, id, level);
      return { text: `${id} is now at ${SAFETY_LABEL[now]}.`, isError: false };
    },
  })];
}
