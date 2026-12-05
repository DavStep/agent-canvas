// The widget kit's renderer (docs/widget-kit.md): a widget is a kit shell of typed blocks from the
// catalogue (shared/widgets/schema.ts), drawn in the chat (in place of render_widget's tool row),
// on the stage, and as a preview's ghost. Only known block types draw; anything else is a line of
// text. Bound blocks read the live snapshot and change as the canvas does. A widget plays its
// arrival once, when it is new (useArrival); otherwise it is drawn complete.
import type { CSSProperties, ReactNode } from 'react';
import { BLOCK_TYPES, type Block, type Widget, type WidgetContent } from '../../../shared/widgets/schema.ts';
import type { ToolItem } from '../chat/items/ToolRow.tsx';
import { useWidget } from '../agui/useAgui.tsx';
import { Carousel } from './kit/Carousel.tsx';
import { useArrival } from './kit/motion.ts';
import { Shell, BlockTitle, type Place } from './kit/Shell.tsx';
import { WorkflowMap } from '../workflows/WorkflowMap.tsx';
import { ActionsBlock } from './blocks/actions.tsx';
import { CardBlock } from './blocks/cards.tsx';
import { ChartBlock } from './blocks/chart.tsx';
import { FilesBlock, GalleryBlock, TextBlock } from './blocks/content.tsx';
import { StatsBlock } from './blocks/stats.tsx';
import { StatusBlock } from './blocks/status.tsx';
import { TableBlock } from './blocks/table.tsx';
import { TimelineBlock } from './blocks/timeline.tsx';

export { WidgetDataProvider, useWidgetData, type WidgetData } from './data.tsx';

/** Block types this page knows; anything else is drawn as text. */
const KNOWN = new Set<string>(BLOCK_TYPES);

/** render_widget's tool, on Claude (`mcp__canvas__render_widget`) or Codex (`canvas/render_widget`). */
export const isWidgetTool = (item: Pick<ToolItem, 'name'>): boolean => /(^|__|\/)render_widget$/.test(item.name);
/** The widget id the tool answered with ("widget:w-1a2b3c4d …"). */
export const widgetIdOf = (output: string | null): string | null => /\bwidget:(w-[a-z0-9-]+)/.exec(output ?? '')?.[1] ?? null;

/** Blocks that read the canvas and change on their own. */
const bound = (b: Block): boolean => (b.type === 'carousel' && b.items.some(bound)) || (b.type === 'status' && !!b.sessions) || (b.type === 'timeline' && !!b.session)
  || (b.type === 'chart' && !!b.usage) || b.type === 'session' || b.type === 'zone' || b.type === 'usage' || b.type === 'threads' || b.type === 'workflow_map';

/** The widget in the chat: a placeholder while it is made, then the card, or its text. */
export function ChatWidget({ item, previewed }: { item: ToolItem; previewed?: ReadonlySet<string> }) {
  const id = widgetIdOf(item.output);
  const widget = useWidget(id);
  if (item.status === 'running' || item.status === 'waiting') {
    return <div className="wk-shell is-chat is-pending" data-testid="agui-widget-pending" aria-busy="true"><div className="wk-ghost"><span /><span /><span /></div></div>;
  }
  if (!widget) return <div className="wk-shell is-chat is-text" data-testid="agui-widget-text"><p className="wk-fallback">{(item.output ?? '').replace(/^widget:\S+\s*/, '') || 'A widget that is no longer available.'}</p></div>;
  // Only the unconfirmed follow-ups mirrored by this chat's composer move there.
  // Tool and confirmation actions keep their original handlers and ordering.
  if (id && previewed?.has(id)) {
    const blocks = widget.blocks.flatMap((block): Block[] => {
      if (block.type !== 'actions') return [block];
      const items = block.items.filter(it => it.action.kind !== 'ask' || it.confirm);
      return items.length ? [{ ...block, items }] : [];
    });
    if (!blocks.length && !widget.title) return null;
    return <WidgetCard widget={{ ...widget, blocks }} place="chat" />;
  }
  return <WidgetCard widget={widget} place="chat" />;
}

export function WidgetCard({ widget, place, header }: { widget: Widget; place: Place; header?: ReactNode }) {
  const animate = useArrival(place === 'stage' ? `stage:${widget.id}` : widget.id, widget.at, Date.now(), { firstSeen: place === 'stage' });
  return <WidgetContentView content={widget} place={place} header={header} animate={animate} at={widget.at} id={widget.id} />;
}

/** Notes own the content directly. Chat and stage additionally have a hub id and arrival time. */
export function WidgetContentView({ content: widget, place, header, animate = false, at, id }: {
  content: WidgetContent; place: Place; header?: ReactNode; animate?: boolean; at?: number; id?: string;
}) {
  const live = widget.blocks.some((b) => b && typeof b === 'object' && bound(b));
  return (
    <Shell place={place} title={widget.title} live={live} asOf={live ? undefined : at} actions={header}
      data-widget-id={id} data-testid="agui-widget" data-arrive={animate ? '' : undefined}>
      {widget.blocks.map((b, i) => <BlockView key={i} block={b} index={i} animate={animate} />)}
    </Shell>
  );
}

/** One block of the catalogue (also drawn by a session's artifacts, web/src/artifacts). */
export function BlockView({ block, index = 0, animate = false }: { block: Block; index?: number; animate?: boolean }) {
  const style = { '--i': index } as CSSProperties;
  if (!block || typeof block !== 'object' || !KNOWN.has((block as { type?: string }).type ?? '')) {
    return <p className="wk-fallback">{(block as { title?: string })?.title ?? 'A block this version cannot show.'}</p>;
  }
  const title = 'title' in block && block.title ? <BlockTitle>{block.title}</BlockTitle> : null;
  return (
    <div className={`wk-block is-${block.type}`} style={style}>
      {title}
      {inner(block, animate)}
    </div>
  );
}

function inner(block: Block, animate: boolean): ReactNode {
  switch (block.type) {
    case 'workflow_map': return <WorkflowMap id={block.id} />;
    case 'status': return <StatusBlock block={block} />;
    case 'carousel': return <Carousel label={block.title || 'Widget pages'}
      names={block.items.map((item, i) => ('title' in item && item.title) || 'Page ' + (i + 1))}
      pages={block.items.map((item, i) => <BlockView key={i} block={item} />)} />;
    case 'table': return <TableBlock block={block} />;
    case 'chart': return <ChartBlock block={block} animate={animate} />;
    case 'files': return <FilesBlock block={block} />;
    case 'gallery': return <GalleryBlock block={block} />;
    case 'timeline': return <TimelineBlock block={block} animate={animate} />;
    case 'stats': return <StatsBlock block={block} animate={animate} />;
    case 'actions': return <ActionsBlock key={JSON.stringify(block.items)} block={block} />;
    case 'text': return <TextBlock block={block} />;
    default: return <CardBlock block={block} animate={animate} />;
  }
}
