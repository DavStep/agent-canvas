// The canvas agent's tools for a session's turn: stop it, message it even while it is busy, and
// take back a queued message. The rules are chatControl.ts's, shared with the project
// orchestrator. tools.ts adds these to CANVAS_TOOLS; only types come from it.
import { z } from 'zod';
import { attachmentsArg } from './taskAttachments.ts';
import { ChatControl } from './chatControl.ts';
import type { CanvasApi, CanvasTool, define as Define, ToolResult } from './tools.ts';

const ok = (text: string): ToolResult => ({ text, isError: false });
const fail = (text: string): ToolResult => ({ text, isError: true });
const NONE = 'Stopping and messaging sessions are not available here.';

function control(api: CanvasApi, id: string): ChatControl | ToolResult {
  if (!api.control) return fail(NONE);
  const snap = api.snapshot();
  if (snap.agent?.id === id) return fail('That is your own conversation.');
  if (!snap.sessions.some((s) => s.id === id)) return fail(`No session has the id ${id}. canvas_overview lists the sessions.`);
  return new ChatControl(api.control, 'agent');
}

const run = async (f: () => Promise<string> | string): Promise<ToolResult> => {
  try { return ok(await f()); } catch (err) { return fail((err as Error).message); }
};

export function controlTools(define: typeof Define): CanvasTool[] {
  return [
    define({
      name: 'stop_session',
      description: "Stops a session's current turn, as the owner's Stop button does: the session keeps its context and can be continued (it is not marked interrupted), and the work it had done stays on disk, uncommitted. Only when sessions collide or the owner asked; give the reason, which the owner sees in the chat. Answers with its state after and what was in flight. A session with no turn running is left alone; one running in another app cannot be stopped from here (the error says so). The owner is asked first.",
      shape: {
        id: z.string().describe('The session (an id from canvas_overview)'),
        reason: z.string().trim().max(300).optional().describe('Why, in a short sentence the owner will read in the chat'),
      },
      safe: false,
      handler: async (api, { id, reason }) => {
        const c = control(api, id);
        if (!(c instanceof ChatControl)) return c;
        return run(async () => {
          const { text, result } = await c.stop(id, reason);
          return `${text}\n${JSON.stringify(result)}`;
        });
      },
    }),
    define({
      name: 'send_to_session',
      description: 'Sends a session a message, also while it is busy. A free session gets it now. A busy one gets it after its current turn (queued, sent by itself, also after an app relaunch), or with `when: "now"` inside the running turn where the provider takes that (Claude, Codex; else it is queued and the result says so). A session waiting for its owner (a permission or a question) is never answered for them: the message waits behind it. The session keeps its own model and permission mode. The owner is asked first.',
      shape: {
        id: z.string().describe('The session (an id from canvas_overview)'),
        prompt: z.string().trim().min(1).describe('The message, complete in itself'),
        when: z.enum(['idle', 'now', 'after_turn']).optional().describe('"after_turn" (default when busy), "now" (into the running turn where supported), or "idle" (only if it is free now, else an error)'),
        attachments: attachmentsArg('this message'),
      },
      safe: false,
      handler: async (api, { id, prompt, when, attachments }) => {
        const c = control(api, id);
        if (!(c instanceof ChatControl)) return c;
        return run(() => c.message(id, { prompt, when, attachments }));
      },
    }),
    define({
      name: 'cancel_queued',
      description: 'Takes back a message queued for a busy session before it is sent: `run` (one queued message, as canvas_overview or read_session list them) or `id` (a session: all of its queued messages).',
      shape: { run: z.string().optional(), id: z.string().optional() },
      safe: true,
      handler: async (api, { run: runId, id }) => {
        if (!api.control) return fail(NONE);
        const c = new ChatControl(api.control, 'agent');
        return run(() => c.cancel({ run: runId, id }));
      },
    }),
  ];
}
