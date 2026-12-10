// The design side of a mind board: frames that hold components, components drawn from a
// description, parts cut from a screenshot, style tokens and their presets, and the deterministic
// arrangement of a component sheet. Pure functions over the saved board, shared by the editor,
// the main process (electron/mindBoards.ts) and the project agent's tools.
import { MAX_NODES_V2, type Crop, type MindBoard, type MindNode, type Preset, type StylePatch, type StyleTokens, type TextStyle, type UiType, type Variables } from './mindBoards.ts';

export const PRESET_TOKENS: Record<Preset, StyleTokens> = {
  graphite: { name: 'Graphite', canvas: '#16181d', surface: '#23262d', text: '#eef0f3', muted: '#9aa1ad', accent: '#7aa7ff', onAccent: '#0b1220', border: '#363b46', radius: 10, font: 'sans', density: 'regular', shadow: 'soft' },
  paper: { name: 'Paper', canvas: '#f6f3ee', surface: '#ffffff', text: '#1d1b18', muted: '#6f6a61', accent: '#2f6b4f', onAccent: '#ffffff', border: '#ddd6cb', radius: 4, font: 'serif', density: 'roomy', shadow: 'soft' },
  terminal: { name: 'Terminal', canvas: '#0b0f0c', surface: '#111a14', text: '#c8f7d0', muted: '#6fae7c', accent: '#39ff88', onAccent: '#04140a', border: '#24452e', radius: 0, font: 'mono', density: 'compact', shadow: 'none' },
  candy: { name: 'Candy', canvas: '#fff4fb', surface: '#ffffff', text: '#2b1638', muted: '#8a6a9a', accent: '#ff4fa3', onAccent: '#ffffff', border: '#f3cde6', radius: 18, font: 'rounded', density: 'roomy', shadow: 'strong' },
};

/** A frame's tokens after a patch: preset first, then the explicit tokens, over what it had. */
export function applyStyle(old: Partial<StyleTokens> | undefined, patch: StylePatch): Partial<StyleTokens> {
  const { preset, ...tokens } = patch;
  return { ...old, ...(preset ? PRESET_TOKENS[preset] : {}), ...tokens };
}

/** Default sizes, chosen so a sheet of them reads at 100%. */
const UI_SIZE: Record<UiType, [number, number]> = {
  button: [140, 40], input: [260, 64], toggle: [220, 32], checkbox: [220, 28], chip: [112, 32], badge: [88, 24],
  card: [280, 160], list: [260, 168], tabs: [340, 40], heading: [320, 52], text: [320, 72], progress: [260, 36],
  avatar: [48, 48], toolbar: [380, 48],
};
export const FRAME_SIZE = { w: 720, h: 480 };
/** A note's fixed width and heights (the original mind-board card). */
export const NOTE_WIDTH = 244;
export const noteHeight = (n: Pick<MindNode, 'asset'>) => n.asset ? 206 : 132;
/** Room above a design node for its name. */
export const LABEL = 22;
const PAD = 32;

/** A frame, a component, a part of an image, or anything inside a frame: drawn bare, its name above it. */
export const isDesign = (n: MindNode) => !!(n.kind || n.ui || n.crop || n.parent);
export const isFrame = (n: MindNode) => n.kind === 'frame';
/** Whether a board uses anything an older copy of the app cannot read (it then saves as version 2). */
export const usesDesign = (b: Pick<MindBoard, 'nodes'>) => b.nodes.some(n => isDesign(n) || n.w !== undefined || n.h !== undefined || n.media || n.style || n.from);
const V3_KEYS = ['box', 'shape', 'font', 'layout', 'sizing', 'order', 'hidden', 'component', 'instanceOf', 'overrides', 'code', 'mode'] as const;
/** Whether a board uses version 3's layers (it then saves as version 3, which copies before it leave out). */
export const usesLayers = (b: Pick<MindBoard, 'nodes' | 'variables'>) => !!b.variables || b.nodes.length > MAX_NODES_V2
  || b.nodes.some(n => (n.kind !== undefined && n.kind !== 'frame') || (n.w ?? 8) < 8 || (n.h ?? 8) < 8 || (isFrame(n) && n.parent !== undefined) || V3_KEYS.some(k => n[k] !== undefined));
export const versionOf = (b: Pick<MindBoard, 'nodes' | 'variables'>): 1 | 2 | 3 => usesLayers(b) ? 3 : usesDesign(b) ? 2 : 1;

/** The pixel ratio (width over height) an image node keeps, when it is known. */
export function aspect(n: Pick<MindNode, 'media' | 'crop'>, natural?: { w: number; h: number }): number | null {
  const m = n.media ?? natural;
  if (!m) return null;
  const c: Crop = n.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  return (m.w * c.w) / (m.h * c.h);
}

const FAMILY_WIDTH: Record<NonNullable<TextStyle['family']>, number> = { sans: 0.58, serif: 0.54, mono: 0.62, rounded: 0.59 };
/** A text layer's size, estimated from its characters: the main process has no fonts to measure with.
    The editor draws the text in this box, so a design reads the same everywhere it is shown. */
export function textSize(n: Pick<MindNode, 'text' | 'font' | 'w' | 'sizing'>): { w: number; h: number } {
  // Auto width never wraps (it is drawn white-space: pre), so an estimate a little short only overhangs.
  const f = n.font ?? {};
  const size = f.size ?? 16, line = Math.ceil(size * (f.lineHeight ?? 1.4));
  const char = size * FAMILY_WIDTH[f.family ?? 'sans'] * (f.weight && f.weight >= 600 ? 1.08 : 1) + (f.letterSpacing ?? 0);
  const lines = (n.text || ' ').split('\n');
  const fixed = n.w !== undefined && (n.sizing?.w ?? 'hug') !== 'hug';
  if (!fixed) return { w: Math.max(8, Math.ceil(Math.max(...lines.map(l => l.length)) * char) + 2), h: Math.max(8, lines.length * line) };
  const perLine = Math.max(1, Math.floor(n.w! / char));
  const count = lines.reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / perLine)), 0);
  return { w: n.w!, h: Math.max(8, count * line) };
}
const SHAPE_SIZE = { rect: [120, 80], ellipse: [80, 80], line: [160, 8], vector: [64, 64] } as const;

/** A node's drawn size. Images keep their ratio from their width. */
export function sizeOf(n: MindNode, natural?: { w: number; h: number }): { w: number; h: number } {
  if (!isDesign(n)) return { w: n.w ?? NOTE_WIDTH, h: n.h ?? noteHeight(n) };
  if (isFrame(n)) return { w: n.w ?? FRAME_SIZE.w, h: n.h ?? FRAME_SIZE.h };
  if (n.kind === 'text') {
    const t = textSize(n);
    return { w: t.w, h: n.h !== undefined && n.sizing?.h === 'fixed' ? n.h : n.h ?? t.h };
  }
  if (n.kind === 'shape') {
    const [w, h] = SHAPE_SIZE[n.shape?.type ?? 'rect'];
    const vb = n.shape?.viewBox;
    if (vb && n.w !== undefined && n.h === undefined) return { w: n.w, h: Math.max(8, Math.round(n.w * vb[3] / vb[2])) };
    return { w: n.w ?? w, h: n.h ?? h };
  }
  if (n.ui) {
    const [w, h] = UI_SIZE[n.ui.type];
    // A list is as tall as its rows, at the roomiest density.
    const rows = n.ui.type === 'list' && n.ui.items?.length ? 16 + n.ui.items.length * 40 : h;
    return { w: n.w ?? w, h: n.h ?? rows };
  }
  if (n.asset) {
    const ratio = aspect(n, natural);
    const fallback = n.media ? Math.min(n.media.w * (n.crop?.w ?? 1), 640) : 320;
    const w = n.w ?? Math.max(24, Math.round(fallback));
    return { w, h: n.h ?? (ratio ? Math.max(8, Math.round(w / ratio)) : Math.round(w * 0.66)) };
  }
  return { w: n.w ?? 240, h: n.h ?? 72 };
}

/** How deep frames may nest. */
export const MAX_DEPTH = 8;
/** Where a node sits on the board: a frame's child is placed from the frame's corner, through every frame it is in. */
export function absolute(n: MindNode, byId: Map<string, MindNode>): { x: number; y: number } {
  let x = n.x, y = n.y, p = n.parent ? byId.get(n.parent) : undefined;
  for (let i = 0; p && i < MAX_DEPTH + 2; i++) { x += p.x; y += p.y; p = p.parent ? byId.get(p.parent) : undefined; }
  return { x, y };
}
/** The frames a node is in, nearest first. */
export function ancestorsOf(n: MindNode, byId: Map<string, MindNode>): MindNode[] {
  const out: MindNode[] = [];
  for (let p = n.parent ? byId.get(n.parent) : undefined; p && out.length <= MAX_DEPTH + 1; p = p.parent ? byId.get(p.parent) : undefined) out.push(p);
  return out;
}
/** Everything in a frame, at any depth, parents before their children. */
export function descendantsOf(nodes: Iterable<MindNode>, frame: string): MindNode[] {
  const kids = new Map<string, MindNode[]>();
  for (const n of nodes) if (n.parent) { const list = kids.get(n.parent) ?? []; list.push(n); kids.set(n.parent, list); }
  const out: MindNode[] = [];
  const walk = (id: string, depth: number) => {
    if (depth > MAX_DEPTH + 1) return;
    for (const c of order(kids.get(id) ?? [])) { out.push(c); walk(c.id, depth + 1); }
  };
  walk(frame, 0);
  return out;
}
/** Reading order (by row, then left to right), after an auto-layout frame's own order. */
const order = (list: MindNode[]) => [...list].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));

/** The board's drawn area: its top-level nodes and a margin. */
export function extentOf(nodes: MindNode[], size: (n: MindNode) => { w: number; h: number } = n => sizeOf(n)): { w: number; h: number } {
  const ids = new Set(nodes.map(n => n.id));
  const top = nodes.filter(n => !n.parent || !ids.has(n.parent));
  return { w: Math.max(360, ...top.map(n => n.x + size(n).w + 36)), h: Math.max(200, ...top.map(n => n.y + size(n).h + 36)) };
}

/** The frame's children in reading order: an auto-layout frame's order, else by row, then left to right. */
export function childrenOf(board: Pick<MindBoard, 'nodes'>, frame: string): MindNode[] {
  return order(board.nodes.filter(n => n.parent === frame));
}

/** A labelled grid of a frame's children, and the frame's size around it. Same input, same layout. */
export function arrange(children: MindNode[], options: { columns?: number; gap?: number } = {}): { places: Map<string, { x: number; y: number }>; w: number; h: number } {
  const gap = options.gap ?? 32;
  const columns = Math.max(1, Math.min(children.length || 1, options.columns ?? Math.ceil(Math.sqrt(children.length))));
  const sizes = children.map(c => sizeOf(c));
  const widths: number[] = Array(columns).fill(0);
  sizes.forEach((s, i) => { widths[i % columns] = Math.max(widths[i % columns]!, s.w); });
  const places = new Map<string, { x: number; y: number }>();
  let y = PAD, row = 0;
  for (let i = 0; i < children.length; i += columns) {
    const tall = Math.max(...sizes.slice(i, i + columns).map(s => s.h));
    let x = PAD;
    for (let j = 0; j < columns && i + j < children.length; j++) {
      places.set(children[i + j]!.id, { x, y: y + LABEL });
      x += widths[j]! + gap;
    }
    y += LABEL + tall + gap;
    row++;
  }
  const w = Math.max(FRAME_SIZE.w / 2, PAD * 2 + widths.reduce((a, b) => a + b, 0) + gap * (columns - 1));
  const h = Math.max(160, row ? y - gap + PAD : PAD * 2);
  return { places, w: Math.round(w), h: Math.round(h) };
}

/** A variant beside its source: right of every top-level frame that shares the source's rows. */
export function besideFrame(board: Pick<MindBoard, 'nodes'>, from: MindNode): { x: number; y: number } {
  const { h } = sizeOf(from);
  let right = from.x + sizeOf(from).w;
  for (const n of board.nodes) {
    if (!isFrame(n) || n.parent) continue;
    const s = sizeOf(n);
    if (n.y < from.y + h && n.y + s.h > from.y) right = Math.max(right, n.x + s.w);
  }
  return { x: right + 96, y: from.y };
}

/** FNV-1a, for short ids that are the same on every run. */
const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};
/** A copy's id in a variant: "<variant>-<source part>", shortened with a stable hash past the id limit. */
export function copyId(variant: string, child: string): string {
  const id = `${variant}-${child}`;
  return id.length <= 64 ? id : `${variant.slice(0, 55)}-${fnv(child)}`;
}
/** Where a screenshot's cut parts go: a frame beside it, named after it. */
export const partsFrameId = (image: string) => `${image.slice(0, 57)}-parts`;

const named = (n: MindNode | undefined) => n ? `“${(n.text || n.ui?.label || n.id).split('\n')[0]!.slice(0, 60)}”` : '';
/** One line saying what an edit did, for Undo. */
export function describeChange(before: MindNode[], after: MindNode[], edges: number): string {
  const was = new Map(before.map(n => [n.id, n])), now = new Map(after.map(n => [n.id, n]));
  const added = after.filter(n => !was.has(n.id)), removed = before.filter(n => !now.has(n.id));
  const changed = after.filter(n => was.has(n.id) && JSON.stringify(was.get(n.id)) !== JSON.stringify(n));
  const parts: string[] = [];
  const one = (verb: string, list: MindNode[]) => {
    if (list.length === 1) parts.push(`${verb} ${named(list[0])}`);
    else if (list.length) parts.push(`${verb} ${list.length} nodes`);
  };
  const frames = added.filter(isFrame);
  if (frames.length === 1 && frames[0]!.from) parts.push(`Add variant ${named(frames[0])}`);
  else one('Add', added);
  one('Remove', removed);
  if (changed.length && changed.every(n => { const o = was.get(n.id)!; return JSON.stringify({ ...o, x: 0, y: 0 }) === JSON.stringify({ ...n, x: 0, y: 0 }); })) one('Move', changed);
  else one('Edit', changed);
  if (!parts.length && edges) parts.push(edges === 1 ? 'Change a connection' : `Change ${edges} connections`);
  return parts.join(', ') || 'Edit the board';
}

/** What a layer is, in a word or two. */
export function kindOf(n: MindNode): string {
  if (isFrame(n)) return n.component ? 'component' : n.instanceOf ? 'instance' : 'frame';
  if (n.kind === 'shape') return n.shape?.type ?? 'rect';
  if (n.kind === 'text') return 'text';
  if (n.ui) return n.ui.type;
  if (n.crop) return 'region';
  if (n.asset) return isDesign(n) ? /\.(mp4|m4v|mov|ogv|webm)$/.test(n.asset) ? 'video' : 'image' : 'media';
  return 'text';
}

/** The board as lines an agent can read: frames with their parts, sizes and positions, at any depth. */
export function outline(board: MindBoard): string[] {
  const byId = new Map(board.nodes.map(n => [n.id, n]));
  const line = (n: MindNode, indent: string) => {
    const { w, h } = sizeOf(n), at = absolute(n, byId);
    const extra = [
      n.style?.name && `${n.style.name} style`, n.from && `copy of ${n.from}`, n.instanceOf && `instance of ${n.instanceOf}`,
      n.layout && `auto layout ${n.layout.mode}`, n.ui?.ref && `from ${n.ui.ref}`, n.code && `code ${n.code.name}`,
      n.crop && `region of asset ${n.asset} (pixels, no layers)`, n.asset && !n.crop && `asset ${n.asset}`, n.hidden && 'hidden',
    ].filter(Boolean).join(', ');
    return `${indent}${n.id}: ${kindOf(n)}${extra ? ` (${extra})` : ''} “${(n.text || n.ui?.label || '').split('\n')[0]!.slice(0, 80)}” at ${at.x},${at.y} size ${w}×${h}`;
  };
  const lines: string[] = [];
  const walk = (n: MindNode, depth: number) => {
    lines.push(line(n, '  '.repeat(depth)));
    if (isFrame(n) && depth <= MAX_DEPTH) for (const c of childrenOf(board, n.id)) walk(c, depth + 1);
  };
  for (const n of board.nodes.filter(n => !n.parent || !byId.has(n.parent))) walk(n, 0);
  return lines;
}
