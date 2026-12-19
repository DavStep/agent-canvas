// The canvas agent's UI tools (docs/agui.md): read what is on screen, open, size and close panels,
// glide, filter and light the board, and compose generative widgets in the chat and on the stage.
// They change only the view, never the owner's data, so every one is safe in every mode. The page
// does the work (web/src/agui/UiController.tsx) and answers what it now shows.
import { z } from 'zod';
import { define, type CanvasApi, type CanvasTool, type ToolResult } from '../agent/tools.ts';
import { PANEL_NAMES, type UiState } from '../../shared/agui/uiState.ts';
import { parseWidget, SESSION_STATES, widgetShape, type Block } from '../../shared/agui/widgets.ts';

const TARGETS = ['session', 'zone', 'note', 'image', 'preview'] as const;
const SIZES = ['narrow', 'medium', 'wide', 'full'] as const;
const PLACES = ['chat', 'stage', 'both'] as const;

const noUi = (): ToolResult => ({ text: 'The window is not open, so nothing on screen can change.', isError: true });

/** What is on screen, in words, for read_ui and after each change. */
export function describeUi(s: UiState): string {
  const p = s.panels;
  const open: string[] = [];
  if (p.agent.open) open.push(`your own chat panel (${p.agent.view === 'full' ? 'full screen' : `${p.agent.width ?? 'default'} px wide`})`);
  if (p.session.open && s.open.session) open.push(`the chat of session ${s.open.session} (${p.session.view === 'full' ? 'full screen' : 'panel'})`);
  if (p.stage.open) open.push(`the stage with ${s.stage.cards.length} card${s.stage.cards.length === 1 ? '' : 's'} (${s.stage.cards.map((c) => `${c.id}${c.pinned ? ' pinned' : ''}`).join(', ')})`);
  if (p.activity.open) open.push('the activity log');
  if (p.settings.open) open.push(`Settings${p.settings.section ? ` at ${p.settings.section}` : ''}`);
  if (p.explorer.zone) open.push(`the file explorer of zone ${p.explorer.zone}`);
  if (p.preview.session) open.push(`the preview of session ${p.preview.session}`);
  const board: string[] = [];
  if (s.board.focus) board.push(s.board.focus.kind === 'fit' ? 'the view fits the whole board' : `the view is on ${s.board.focus.kind} ${s.board.focus.id}`);
  if (s.board.lit.length) board.push(`lit: ${s.board.lit.join(', ')}`);
  const f = s.board.filter;
  if (f) board.push(`filtered to ${[f.state && `state ${f.state}`, f.zone && `zone ${f.zone}`, f.query && `"${f.query}"`].filter(Boolean).join(', ')}`);
  return `Open: ${open.length ? open.join('; ') : 'only the canvas'}. Board: ${board.length ? board.join('; ') : 'as the owner left it'}.`;
}

const ask = async (api: CanvasApi, action: Parameters<NonNullable<CanvasApi['ui']>['request']>[0], args: Record<string, unknown>): Promise<ToolResult> => {
  if (!api.ui) return noUi();
  const r = await api.ui.request(action, args);
  return r.isError ? r : { text: `${r.text} ${describeUi(api.ui.state())}`.trim(), isError: false };
};

/** A widget's facts in words, so the agent knows what the owner sees without repeating it. */
function blockSummary(b: Block): string {
  switch (b.type) {
    case 'status': return b.sessions ? `a live status list of sessions${b.sessions.state ? ` that are ${b.sessions.state}` : ''}${b.sessions.zone ? ` in ${b.sessions.zone}` : ''}` : `a status list of ${b.items?.length ?? 0} rows`;
    case 'table': return `a table of ${b.rows.length} rows (${b.columns.join(', ')})`;
    case 'carousel': return `a carousel of ${b.items.length} ${b.items[0]!.type} blocks`;
    case 'chart': return `a ${b.kind} chart${b.usage ? ` of usage (${b.usage})` : ''}`;
    case 'files': return `${b.files.length} files${b.diff ? ' with a diff' : ''}`;
    case 'gallery': return `${b.images.length} images`;
    case 'workflow_map': return 'the recorded steps and dependencies for ' + b.id;
    case 'timeline': return b.session ? `the live run of session ${b.session}` : `a timeline of ${b.steps?.length ?? 0} steps`;
    case 'stats': return `${b.items.length} figures`;
    case 'actions': return `buttons: ${b.items.map((i) => i.label).join(', ')}`;
    case 'text': return 'text';
    default: return `the ${b.type} card${b.id ? ` of ${b.id}` : ''}`;
  }
}

export const UI_TOOLS: CanvasTool[] = [
  define({
    name: 'read_ui',
    description: 'What is on the owner\'s screen now: which panels are open and how wide, the stage\'s cards, where the board\'s view is, what is lit and filtered.',
    shape: {}, safe: true, readOnly: true,
    handler: async (api) => (api.ui ? { text: describeUi(api.ui.state()), isError: false } : noUi()),
  }),
  define({
    name: 'open_panel',
    description: 'Only when asked to change the view, open, focus or resize a panel beside the canvas. Use project_status for preview status. agent: your own chat. session: a session\'s chat (give its id). stage: the stage of cards. activity: the activity log. settings: Settings (a section by name, like "Voice" or "Usage"). explorer: a zone\'s files (give the zone id). preview: a session\'s browser preview (give its id). size sets the width of the agent or session panel: narrow, medium, wide, or full (full screen). Use it while you talk, to show what you mean.',
    shape: {
      panel: z.enum(PANEL_NAMES as [string, ...string[]]),
      id: z.string().optional().describe('The session or zone id, for session, explorer and preview'),
      section: z.string().max(60).optional().describe('For settings: the section to open at'),
      size: z.enum(SIZES).optional(),
    },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'open_panel', args),
  }),
  define({
    name: 'close_panel',
    description: 'Close a panel opened beside the canvas (the same names as open_panel).',
    shape: { panel: z.enum(PANEL_NAMES as [string, ...string[]]) },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'close_panel', args),
  }),
  define({
    name: 'navigate_board',
    description: 'Only when asked to move the view, glide the canvas\'s view to a session card, zone, note, image or preview (by id from canvas_overview, or its name), or fit the whole board in view with fit true. It moves the view only; nothing on the board moves.',
    shape: {
      kind: z.enum(TARGETS).optional(),
      id: z.string().optional(),
      name: z.string().optional(),
      fit: z.boolean().optional().describe('Fit the whole board in view'),
    },
    safe: true, readOnly: true,
    handler: (api, args) => (args.fit || args.id || args.name ? ask(api, 'navigate_board', args) : Promise.resolve({ text: 'Give an id or name to glide to, or fit true.', isError: true })),
  }),
  define({
    name: 'filter_board',
    description: 'Dim every session card outside a filter, so what matters stands out: by state, by zone id, or by words in the name. Call it with nothing to clear the filter. Nothing moves.',
    shape: {
      state: z.enum(SESSION_STATES).optional(),
      zone: z.string().optional(),
      query: z.string().max(80).optional(),
    },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'filter_board', args),
  }),
  define({
    name: 'light',
    description: 'Light several things on the canvas at once (sessions, zones, notes, images), without moving the view, for "these three". clear true puts every light out. point_at lights one thing and glides to it.',
    shape: {
      items: z.array(z.object({ kind: z.enum(TARGETS).optional(), id: z.string().optional(), name: z.string().optional() })).max(20).optional(),
      clear: z.boolean().optional(),
    },
    safe: true, readOnly: true,
    handler: (api, args) => ask(api, 'light', args),
  }),
  define({
    name: 'render_widget',
    description: 'Show a live widget in your answer (place chat, the default), on the stage beside the canvas (stage), or both. A widget is a card of 1 to 6 blocks: session, zone, usage, threads (the app\'s own cards, by id); status (a list of sessions bound live with sessions:{state, zone, query}, or literal items); table (columns, rows); carousel (items: 3 to 8 blocks of the same type, one per swipeable page); chart (kind line, column, bar or donut; items, or categories and series; or usage: a period to chart tokens by day); files (paths with added/removed, and an optional unified diff); gallery (board image ids); workflow_map (id workflow:<run>, plan:<owner>:<createdAt>, or assignments:<origin>, live recorded steps and dependencies); timeline (session: a run\'s steps live, or literal steps and progress); stats (labelled figures); actions (up to 4 buttons: open_session, point_at, open_panel, navigate_board, ask, or tool with a canvas tool name; a tool that changes things always asks the owner to confirm); text (markdown). Prefer bound blocks for anything on the canvas: they read the app\'s numbers, so never write those yourself. Answers the widget id; do not repeat in words what the widget shows.',
    shape: { ...widgetShape, place: z.enum(PLACES).optional() },
    safe: true, readOnly: true,
    handler: async (api, args) => {
      if (!api.ui) return noUi();
      const parsed = parseWidget({ title: args.title, blocks: args.blocks });
      if (!parsed.ok) return { text: `The widget is not valid: ${parsed.issues}`, isError: true };
      const widget = api.ui.addWidget({ ...(parsed.title ? { title: parsed.title } : {}), blocks: parsed.blocks });
      const place = args.place ?? 'chat';
      let stage = '';
      if (place !== 'chat') {
        const r = await api.ui.request('stage', { tool: 'show_card', args: { kind: 'widget', id: widget.id } });
        stage = r.isError ? ` It could not go on the stage: ${r.text}` : ' It is on the stage.';
      }
      return { text: `widget:${widget.id} Showing ${widget.title ? `"${widget.title}": ` : ''}${parsed.blocks.map(blockSummary).join('; ')}.${stage}`, isError: false };
    },
  }),
];

/** Every tool's call shows in the AG-UI stream; this tells the page which ones ran, so it can
    light what they touched. */
export function withToolEvents(tools: CanvasTool[], ran: ((name: string, args: Record<string, unknown>, r: ToolResult) => void) | undefined): CanvasTool[] {
  if (!ran) return tools;
  return tools.map((t) => ({
    ...t,
    handler: async (api, args) => {
      const r = await t.handler(api, args);
      try { ran(t.name, args, r); } catch { /* the stream is a view; never fail a tool for it */ }
      return r;
    },
  }));
}
