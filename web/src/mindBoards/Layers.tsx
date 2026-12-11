// A design board's layers as the board draws them: frames with their paint and what is in them (at
// any depth), shapes, vectors, styled text, drawn components, images and regions. The editor draws
// layered frames with it, and the hidden page that makes screenshots for the design tools
// (DesignRender.tsx) draws the same, so a screenshot is what the owner sees.
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { isFrame, sizeOf } from '../../../shared/designBoard.ts';
import { modeOf, resolvePaint } from '../../../shared/designLayers.ts';
import { mediaUrl, type MindBoard, type MindNode } from '../../../shared/mindBoards.ts';
import { ComponentView, CropView, styleVars } from './DesignParts.tsx';

const FAMILIES = { sans: 'var(--font-sans)', serif: "'Iowan Old Style', 'Charter', Georgia, serif", mono: 'var(--font-mono)', rounded: "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif" } as const;
const SHADOWS = { none: 'none', soft: '0 1px 2px rgb(0 0 0 / 10%), 0 4px 14px rgb(0 0 0 / 10%)', strong: '0 2px 4px rgb(0 0 0 / 14%), 0 10px 28px rgb(0 0 0 / 18%)' } as const;
const VIDEO = /\.(mp4|m4v|mov|ogv|webm)$/;

export interface LayerContext {
  root: string;
  board: MindBoard;
  byId: Map<string, MindNode>;
  kids: Map<string, MindNode[]>;
  /** Images' natural sizes, when the board did not store them. */
  natural?: Record<string, { w: number; h: number }>;
  onImage?(n: MindNode, img: HTMLImageElement): void;
  /** What the editor adds to a layer to select and move it. */
  props?(n: MindNode): HTMLAttributes<HTMLElement> & Record<`data-${string}`, string>;
}

export function layerContext(root: string, board: MindBoard, nodes: MindNode[] = board.nodes): Omit<LayerContext, 'props' | 'onImage' | 'natural'> {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const kids = new Map<string, MindNode[]>();
  for (const n of nodes) if (n.parent) { const list = kids.get(n.parent) ?? []; list.push(n); kids.set(n.parent, list); }
  for (const list of kids.values()) list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.y - b.y || a.x - b.x);
  return { root, board, byId, kids };
}

/** Whether a frame is drawn as layers (its children bare, no labels), as a design tool does, rather
    than as a sheet of labelled parts. */
export const layered = (f: MindNode) => !!(f.layout || f.box || f.component || f.instanceOf || f.parent || f.mode);
/** Whether a node is drawn by Layer, inside or outside a frame. */
export const isLayer = (n: MindNode, byId: Map<string, MindNode>) => n.kind === 'shape' || n.kind === 'text' || (isFrame(n) && layered(n))
  || (!!n.parent && !!byId.get(n.parent) && layered(byId.get(n.parent)!));

export function Layer({ n, ctx }: { n: MindNode; ctx: LayerContext }): ReactNode {
  if (n.hidden) return null;
  const s = sizeOf(n, n.asset ? ctx.natural?.[n.asset] : undefined);
  const mode = modeOf(n, ctx.byId, ctx.board.variables);
  const paint = (p: string | null | undefined) => resolvePaint(p, ctx.board.variables, mode);
  const extra = ctx.props?.(n) ?? {};
  const style: CSSProperties = { position: 'absolute', left: n.x, top: n.y, width: s.w, height: s.h, ...extra.style };
  const box = n.box ?? (n.kind === 'shape' ? n.shape : undefined);
  if (box) {
    const fill = paint(box.fill), stroke = paint(box.stroke);
    if (fill && n.shape?.type !== 'line' && n.shape?.type !== 'vector') style.background = fill;
    if (stroke && n.shape?.type !== 'line' && n.shape?.type !== 'vector') style.boxShadow = `inset 0 0 0 ${box.strokeWidth ?? 1}px ${stroke}`;
    if (box.radius !== undefined) style.borderRadius = box.radius;
    if (box.opacity !== undefined) style.opacity = box.opacity;
    if (box.shadow && box.shadow !== 'none') style.boxShadow = [style.boxShadow, SHADOWS[box.shadow]].filter(Boolean).join(', ');
  }
  if (n.box?.clip) style.overflow = 'hidden';
  if (n.kind === 'shape' && n.shape?.type === 'ellipse') style.borderRadius = '50%';
  const cls = `ly ly-${isFrame(n) ? 'frame' : n.kind ?? (n.ui ? 'ui' : n.asset ? 'media' : 'text')} ${extra.className ?? ''}`;
  const { className: _c, style: _s, ...rest } = extra;
  let body: ReactNode = null;
  if (isFrame(n)) {
    Object.assign(style, styleVars(n.style));
    if (n.style?.canvas && !box?.fill) style.background = n.style.canvas;
    body = (ctx.kids.get(n.id) ?? []).map(k => <Layer key={k.id} n={k} ctx={ctx} />);
  } else if (n.kind === 'text') {
    const f = n.font ?? {};
    Object.assign(style, {
      fontSize: f.size ?? 16, fontWeight: f.weight ?? 400, lineHeight: f.lineHeight ?? 1.4, letterSpacing: f.letterSpacing,
      textAlign: f.align ?? 'left', color: paint(f.color) ?? 'var(--dc-text, currentColor)', fontFamily: f.family ? FAMILIES[f.family] : 'var(--dc-font, var(--font-sans))',
      fontStyle: f.italic ? 'italic' : undefined, textDecoration: f.decoration === 'underline' ? 'underline' : f.decoration === 'strike' ? 'line-through' : undefined,
      // Auto width (hug) never wraps, as in a design tool: lines break only where the text does.
      whiteSpace: (n.sizing?.w ?? 'hug') === 'hug' ? 'pre' : 'pre-wrap', overflowWrap: 'anywhere',
    } satisfies CSSProperties);
    body = n.text;
  } else if (n.kind === 'shape' && n.shape && (n.shape.type === 'line' || n.shape.type === 'vector')) {
    const sh = n.shape;
    body = sh.type === 'line'
      ? <svg width={s.w} height={s.h} aria-hidden="true"><line x1={0} y1={s.h / 2} x2={s.w} y2={s.h / 2} stroke={paint(sh.stroke ?? sh.fill) ?? 'currentColor'} strokeWidth={sh.strokeWidth ?? 1} /></svg>
      : <svg width={s.w} height={s.h} viewBox={(sh.viewBox ?? [0, 0, s.w, s.h]).join(' ')} aria-hidden="true">
        {(sh.paths ?? []).map((p, i) => <path key={i} d={p.d} fill={p.fill === null ? 'none' : paint(p.fill ?? sh.fill) ?? 'currentColor'}
          stroke={paint(p.stroke ?? sh.stroke)} strokeWidth={p.strokeWidth ?? sh.strokeWidth} fillRule={p.rule} />)}
      </svg>;
  } else if (n.ui) body = <ComponentView ui={n.ui} />;
  else if (n.asset) {
    const url = mediaUrl(ctx.root, ctx.board.id, n.asset);
    body = n.crop ? <CropView src={url} crop={n.crop} alt={n.text} />
      : VIDEO.test(n.asset) ? <video src={url} preload="metadata" muted aria-label={n.text} />
      : <img src={url} alt={n.text} draggable={false} onLoad={e => ctx.onImage?.(n, e.currentTarget)} />;
  } else if (n.kind !== 'shape') body = <span className="dc dc-text">{n.text}</span>;
  if (n.style && !isFrame(n)) Object.assign(style, styleVars(n.style));
  return <div {...rest} className={cls} style={style}>{body}</div>;
}
