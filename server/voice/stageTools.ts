// The stage: what the canvas agent points at and puts up while it talks on a voice call. One set
// of definitions serves both voices: the canvas agent's MCP server (a call in speech mode, where
// the agent's own chat answers) and the realtime model (mirrored by voiceTools.ts). The page does
// the work (web/src/voice/call.ts); here the handler only hands the command over.
//
// Adapted from voicestage by snek-git, used with permission (its stage tools: compose, point,
// pin, clear, read_stage). See NOTICE.
import { z } from 'zod';
import { define, type CanvasApi, type CanvasTool } from '../agent/tools.ts';

export const STAGE_CARD_KINDS = ['session', 'zone', 'usage', 'threads'] as const;
/** Stage cards the page also takes: a generative widget (render_widget with place stage). */
export const PAGE_CARD_KINDS = [...STAGE_CARD_KINDS, 'widget'] as const;
export const TARGET_KINDS = ['session', 'zone', 'note', 'image', 'preview'] as const;

const ask = async (api: CanvasApi, tool: string, args: Record<string, unknown>) => {
  if (!api.voiceStage) return { text: 'The stage is not available in this app.', isError: true };
  return api.voiceStage(tool, args);
};

export const STAGE_TOOLS: CanvasTool[] = [
  define({
    name: 'point_at',
    description: 'During a voice call: glide the canvas to a session card, zone, note, image or preview and light it up, right before you talk about it. Give the id from canvas_overview, or its name.',
    shape: {
      kind: z.enum(TARGET_KINDS).optional().describe('What it is; leave out to search every kind'),
      id: z.string().optional().describe('Its id from canvas_overview'),
      name: z.string().optional().describe('Instead of id: its name as shown'),
    },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'point_at', args),
  }),
  define({
    name: 'show_card',
    description: 'During a voice call: put a card on the stage beside the canvas. session: one session in brief (give its id); zone: a zone and its sessions (give its id); usage: what the agents cost over a period; threads: the open threads. The card reads its own facts from the app, so never say numbers it does not show. At most three loose cards; a fourth takes off the oldest unpinned one. Answers with the card id and what it shows.',
    shape: {
      kind: z.enum(STAGE_CARD_KINDS),
      id: z.string().optional().describe('The session or zone id, for session and zone cards'),
      period: z.enum(['today', '7d', '30d', 'all']).optional().describe('For usage; default 7d'),
    },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'show_card', args),
  }),
  define({
    name: 'pin_card',
    description: 'Keep a voice stage card. Use set_chat_flags to pin a chat. Without an id, the card talked about last.',
    shape: { id: z.string().optional().describe('The stage card id from show_card or read_stage') },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'pin_card', args),
  }),
  define({
    name: 'clear_stage',
    description: 'During a voice call: take cards off the stage ("clear the stage"). Without ids, every card, pinned ones included when all is true.',
    shape: {
      ids: z.array(z.string()).optional().describe('Stage card ids; leave out for every unpinned card'),
      all: z.boolean().optional().describe('Pinned cards too'),
    },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'clear_stage', args),
  }),
  define({
    name: 'read_stage',
    description: 'During a voice call: what is on the stage now (each card with its id, kind, title, whether pinned) and what is lit on the canvas.',
    shape: {}, safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'read_stage', args),
  }),
];

/** The two silent tools of a realtime call: they end the voice's turn without a reply. */
export const SILENT_TOOL_DEFS = [
  {
    name: 'wait_for_user',
    description: 'Call this when the latest audio needs no spoken reply: silence, background noise, side talk, speech not addressed to you, or a bare "ok" or "thanks" that answers nothing you asked. Ends the turn without a reply.',
  },
  {
    name: 'end_call',
    description: 'Hang up. Call it when the owner ends the call or asks you to say goodbye, right after one short goodbye in the same turn. The call ends once the goodbye has been heard.',
  },
];
