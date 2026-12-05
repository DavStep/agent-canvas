// The generative widget catalogue (docs/agui.md, docs/widget-kit.md): the only UI the canvas agent can compose. A
// widget is a card of typed blocks; each block either binds to the app's live data (and redraws
// as it changes) or carries literal data. Main validates every widget with these schemas before
// it reaches the page; the page draws only the types it knows, and anything else as text.
//
// The block kinds and chart marks follow voicestage's widget spec (docs/widget-spec.md) by
// snek-git, used with permission. See NOTICE.
import { z } from 'zod';

const label = z.string().trim().min(1).max(120);
const short = z.string().trim().max(240);
const id = z.string().trim().min(1).max(200);
export const TONES = ['ok', 'warn', 'error', 'busy', 'idle', 'info'] as const;
const tone = z.enum(TONES);

export const SESSION_STATES = ['needs_you', 'working', 'interrupted', 'idle', 'done'] as const;

/** Rows of sessions from the live canvas, or literal rows. */
const statusBlock = z.object({
  type: z.literal('status'),
  title: label.optional(),
  sessions: z.object({
    state: z.enum(SESSION_STATES).optional().describe('Only sessions in this state'),
    zone: id.optional().describe('Only sessions in this zone (its id)'),
    query: short.optional().describe('Only sessions whose name contains this'),
  }).optional().describe('Bind to the canvas: rows update live'),
  items: z.array(z.object({
    label, detail: short.optional(), tone: tone.optional(),
    session: id.optional().describe('A session id: the row opens its chat'),
  })).max(30).optional().describe('Literal rows, when not bound'),
}).refine((b) => (b.sessions ? 1 : 0) + (b.items ? 1 : 0) === 1, 'A status block takes sessions (bound) or items (literal), one of the two');

const tableBlock = z.object({
  type: z.literal('table'),
  title: label.optional(),
  columns: z.array(z.string().trim().max(60)).min(1).max(8),
  rows: z.array(z.array(z.union([z.string().max(240), z.number()])).max(8)).max(50),
  /** Right-align the columns holding numbers. */
  numeric: z.array(z.number().int().min(0).max(7)).max(8).optional(),
});

const item = z.object({ label: z.string().trim().min(1).max(60), value: z.number().finite(), display: z.string().max(40).optional(),
  tone: tone.optional().describe('Colours this item as a state (ok, warn, error, busy, idle, info), like counts of sessions or checks by state; leave out for ordinary series colours') });
export const CHART_KINDS = ['line', 'column', 'bar', 'donut'] as const;
const chartBlock = z.object({
  type: z.literal('chart'),
  kind: z.enum(CHART_KINDS),
  title: label.optional(),
  unit: z.string().max(12).optional().describe('Shown after values, like "%" or "tokens"'),
  /** Binds to Account → Local activity history: tokens by day for a period. */
  usage: z.enum(['today', '7d', '30d', 'all']).optional(),
  items: z.array(item).max(24).optional().describe('bar, column, donut: one value per label'),
  categories: z.array(z.string().max(30)).max(36).optional().describe('line, column: the x labels'),
  series: z.array(z.object({ label: z.string().trim().min(1).max(40), values: z.array(z.number().finite()).max(36) })).max(4).optional().describe('line, column: one or more series over the categories'),
}).superRefine((b, ctx) => {
  if (b.usage) return;
  const hasItems = (b.items?.length ?? 0) > 0;
  const hasSeries = (b.series?.length ?? 0) > 0;
  if (b.kind === 'bar' || b.kind === 'donut') {
    if (!hasItems) ctx.addIssue({ code: 'custom', message: `A ${b.kind} chart needs items` });
  } else if (b.kind === 'line') {
    if (!hasSeries || !b.categories) ctx.addIssue({ code: 'custom', message: 'A line chart needs categories and series' });
  } else if (!hasItems && !(hasSeries && b.categories)) ctx.addIssue({ code: 'custom', message: 'A column chart needs items, or categories and series' });
  if (b.series && b.categories && b.series.some((s) => s.values.length !== b.categories!.length)) {
    ctx.addIssue({ code: 'custom', message: 'Each series needs one value per category' });
  }
});

const filesBlock = z.object({
  type: z.literal('files'),
  title: label.optional(),
  files: z.array(z.object({
    path: z.string().trim().min(1).max(400),
    added: z.number().int().min(0).optional(),
    removed: z.number().int().min(0).optional(),
    status: z.enum(['added', 'modified', 'deleted', 'renamed']).optional(),
  })).max(40),
  diff: z.string().max(40_000).optional().describe('A unified diff to show under the list'),
});

const galleryBlock = z.object({
  type: z.literal('gallery'),
  title: label.optional(),
  images: z.array(z.object({ item: id.describe('A board image id from canvas_overview'), caption: short.optional() })).min(1).max(12),
});

export const STEP_STATES = ['done', 'active', 'pending', 'failed'] as const;
const timelineBlock = z.object({
  type: z.literal('timeline'),
  title: label.optional(),
  session: id.optional().describe('Bind to a session: its run so far, live'),
  steps: z.array(z.object({ label, status: z.enum(STEP_STATES), detail: short.optional() })).max(20).optional(),
  progress: z.object({ done: z.number().min(0), total: z.number().min(1) }).optional(),
}).refine((b) => b.session !== undefined || (b.steps?.length ?? 0) > 0 || b.progress !== undefined, 'A timeline takes a session, steps or progress');

const statsBlock = z.object({
  type: z.literal('stats'),
  title: label.optional(),
  items: z.array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(40), detail: short.optional(), tone: tone.optional() })).min(1).max(6),
});

/** What a button does. Only these; a tool that changes things always asks for a Confirm. */
export const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open_session'), id }),
  z.object({ kind: z.literal('point_at'), target: z.enum(['session', 'zone', 'note', 'image']), id }),
  z.object({ kind: z.literal('open_panel'), panel: z.enum(['agent', 'stage', 'activity', 'settings', 'explorer']), id: id.optional(), section: z.string().max(60).optional() }),
  z.object({ kind: z.literal('navigate_board'), target: z.enum(['session', 'zone', 'note', 'image', 'fit']), id: id.optional() }),
  z.object({ kind: z.literal('ask'), text: z.string().trim().min(1).max(2000).describe('Sent to you as the owner\'s message') }),
  z.object({ kind: z.literal('tool'), name: z.string().regex(/^[a-z_]{2,40}$/), args: z.record(z.string(), z.unknown()).optional() }),
]);
export type WidgetAction = z.infer<typeof actionSchema>;

const actionsBlock = z.object({
  type: z.literal('actions'),
  title: label.optional(),
  items: z.array(z.object({
    label: z.string().trim().min(1).max(40),
    action: actionSchema,
    tone: z.enum(['primary', 'neutral', 'danger']).optional(),
    confirm: z.boolean().optional().describe('Ask for a second click first; always on for tools that change things'),
  })).min(1).max(4),
});

const textBlock = z.object({ type: z.literal('text'), markdown: z.string().trim().min(1).max(4000) });

/** The existing stage cards, as blocks: their facts come from the app (web/src/voice/stageFacts.ts). */
const cardBlock = z.object({
  type: z.enum(['session', 'zone', 'usage', 'threads']),
  id: id.optional().describe('The session or zone id'),
  period: z.enum(['today', '7d', '30d', 'all']).optional().describe('For usage'),
});

const workflowMap = z.object({ type: z.literal('workflow_map'), id: id.describe('workflow:<run>, plan:<owner>:<createdAt>, or assignments:<origin>') });
const leafBlock = z.union([workflowMap, statusBlock, tableBlock, chartBlock, filesBlock, galleryBlock, timelineBlock, statsBlock, actionsBlock, textBlock, cardBlock]);
const carouselBlock = z.object({
  type: z.literal('carousel'),
  title: label.optional(),
  items: z.array(leafBlock).min(3).max(8).refine(items => items.every(b => b.type === items[0]?.type),
    'Carousel pages must use the same block type'),
});
export const blockSchema = z.union([leafBlock, carouselBlock]);
export type Block = z.infer<typeof blockSchema>;
export type BlockType = Block['type'];
export const BLOCK_TYPES = ['workflow_map', 'carousel', 'status', 'table', 'chart', 'files', 'gallery', 'timeline', 'stats', 'actions', 'text', 'session', 'zone', 'usage', 'threads'] as const;

export const widgetShape = {
  title: label.optional(),
  blocks: z.array(blockSchema).min(1).max(6),
};
export const widgetSchema = z.object(widgetShape);

export type WidgetContent = z.infer<typeof widgetSchema>;

export interface Widget extends WidgetContent {
  id: string;
  /** When it was made, for "As of". */
  at: number;
}

/** A widget the page cannot draw (an old one, or one from a newer app): its text, plainly. */
export function widgetText(w: { title?: string; blocks?: unknown[] }): string {
  const parts: string[] = [];
  if (w.title) parts.push(w.title);
  for (const b of w.blocks ?? []) {
    const block = b as Record<string, unknown>;
    if (typeof block.title === 'string') parts.push(block.title);
    if (typeof block.markdown === 'string') parts.push(block.markdown);
  }
  return parts.join(' · ') || 'A widget';
}

/** Checks a widget; answers it, or the issues in one line each. */
export function parseWidget(input: unknown): { ok: true; title?: string; blocks: Block[] } | { ok: false; issues: string } {
  const r = widgetSchema.safeParse(input);
  if (r.success) return { ok: true, ...(r.data.title ? { title: r.data.title } : {}), blocks: r.data.blocks };
  return { ok: false, issues: r.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || 'widget'}: ${i.message}`).join('; ') };
}

/** Checks one block on the page, so an unknown or broken one draws as text. */
export const isBlock = (b: unknown): b is Block => blockSchema.safeParse(b).success;
