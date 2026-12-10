// Version 3 of a design board, in the manner of a design tool: auto layout, components and their
// instances, and variables with modes. Pure functions over a board's nodes. The main process runs
// them on every save (electron/mindBoards.ts), so what is stored is already laid out: the editor,
// the renderer of screenshots and the code an agent is given all read the same positions.
import { ancestorsOf, copyId, descendantsOf, isFrame, MAX_DEPTH, sizeOf } from './designBoard.ts';
import type { LayoutSpec, MindNode, Override, Variables } from './mindBoards.ts';

type Nodes = Map<string, MindNode>;

const pads = (l: LayoutSpec): [number, number, number, number] =>
  typeof l.padding === 'number' ? [l.padding, l.padding, l.padding, l.padding] : l.padding ?? [0, 0, 0, 0];

/** A layout frame's sizing on one axis: hug by default, as a design tool's auto layout does. */
const sizingOf = (n: MindNode, axis: 'w' | 'h') => n.sizing?.[axis] ?? (n.layout || n.kind === 'text' ? 'hug' : 'fixed');

function kidsOf(nodes: Nodes): Map<string, MindNode[]> {
  const kids = new Map<string, MindNode[]>();
  for (const n of nodes.values()) if (n.parent) { const list = kids.get(n.parent) ?? []; list.push(n); kids.set(n.parent, list); }
  return kids;
}
const ordered = (list: MindNode[]) => [...list].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));

/** Every frame, deepest first. */
function framesByDepth(nodes: Nodes): MindNode[] {
  const depth = (n: MindNode) => ancestorsOf(n, nodes).length;
  return [...nodes.values()].filter(isFrame).sort((a, b) => depth(b) - depth(a));
}

/** One auto-layout frame's hug size from its children as they are now. */
function hug(f: MindNode, kids: MindNode[], nodes: Nodes): void {
  const l = f.layout!;
  const [t, r, b, lft] = pads(l), gap = l.gap ?? 0;
  const row = l.mode === 'row';
  const sizes = kids.map(k => sizeOf(nodes.get(k.id)!));
  const main = sizes.reduce((s, z) => s + (row ? z.w : z.h), 0) + gap * Math.max(0, kids.length - 1);
  const cross = Math.max(0, ...sizes.map(z => row ? z.h : z.w));
  const next = { ...f };
  const wantW = row ? main + lft + r : cross + lft + r, wantH = row ? cross + t + b : main + t + b;
  if (sizingOf(f, 'w') === 'hug' && !(l.wrap && row)) next.w = Math.max(8, Math.round(wantW));
  if (sizingOf(f, 'h') === 'hug') next.h = Math.max(8, Math.round(wantH));
  nodes.set(f.id, next);
}

/** Places one auto-layout frame's children inside its size, and sizes those that fill or stretch. */
function place(f: MindNode, kids: MindNode[], nodes: Nodes): void {
  const l = f.layout!;
  const [t, r, b, lft] = pads(l), gap = l.gap ?? 0;
  const row = l.mode === 'row';
  const size = sizeOf(f);
  const innerMain = (row ? size.w - lft - r : size.h - t - b), innerCross = (row ? size.h - t - b : size.w - lft - r);
  const mainKey = row ? 'w' : 'h', crossKey = row ? 'h' : 'w';
  // Rows of children: one, or as many as fit when a row wraps.
  const lines: MindNode[][] = [];
  if (l.wrap && row) {
    let line: MindNode[] = [], used = 0;
    for (const k of kids) {
      const w = sizeOf(nodes.get(k.id)!).w;
      if (line.length && used + gap + w > innerMain) { lines.push(line); line = []; used = 0; }
      used += (line.length ? gap : 0) + w;
      line.push(k);
    }
    if (line.length) lines.push(line);
  } else lines.push(kids);
  let crossAt = row ? t : lft;
  for (const line of lines) {
    const current = line.map(k => nodes.get(k.id)!);
    const fills = current.filter(k => sizingOf(k, mainKey) === 'fill');
    const fixedMain = current.filter(k => sizingOf(k, mainKey) !== 'fill').reduce((s, k) => s + sizeOf(k)[mainKey], 0);
    const free = innerMain - fixedMain - gap * Math.max(0, current.length - 1);
    const share = fills.length ? Math.max(8, Math.floor(free / fills.length)) : 0;
    const lineCross = lines.length > 1 ? Math.max(...current.map(k => sizeOf(k)[crossKey])) : innerCross;
    let at = row ? lft : t;
    let between = gap;
    if (!fills.length && free > 0) {
      if (l.justify === 'center') at += free / 2;
      else if (l.justify === 'end') at += free;
      else if (l.justify === 'between' && current.length > 1) between = gap + free / (current.length - 1);
    }
    for (const k of current) {
      const next: MindNode = { ...k };
      if (sizingOf(k, mainKey) === 'fill') next[mainKey] = share;
      // Stretch fills the cross axis, as CSS's does, except for a layer set to a fixed size there and
      // for text that hugs its words (its code says self-start).
      if ((l.align === 'stretch' && k.sizing?.[crossKey] !== 'fixed' && !(k.kind === 'text' && sizingOf(k, crossKey) === 'hug')) || sizingOf(k, crossKey) === 'fill') next[crossKey] = Math.max(8, Math.round(lineCross));
      const s = sizeOf(next);
      const off = l.align === 'center' ? (lineCross - s[crossKey]) / 2 : l.align === 'end' ? lineCross - s[crossKey] : 0;
      next.x = Math.max(0, Math.round(row ? at : crossAt + off));
      next.y = Math.max(0, Math.round(row ? crossAt + off : at));
      nodes.set(k.id, next);
      at += s[mainKey] + between;
    }
    crossAt += lineCross + gap;
  }
  if (l.wrap && row && sizingOf(f, 'h') === 'hug') nodes.set(f.id, { ...nodes.get(f.id)!, h: Math.max(8, Math.round(crossAt - gap + b)) });
}

/** Lays out every auto-layout frame: sizes from the inside out, then places from the outside in.
    Twice, so text that wraps in a filled width gives its new height to the frames around it. */
export function layoutAll(nodes: Nodes): void {
  for (let pass = 0; pass < 2; pass++) {
    const frames = framesByDepth(nodes).filter(f => f.layout);
    if (!frames.length) return;
    let kids = kidsOf(nodes);
    for (const f of frames) hug(nodes.get(f.id)!, ordered((kids.get(f.id) ?? []).filter(k => !k.hidden)), nodes);
    for (const f of [...frames].reverse()) {
      kids = kidsOf(nodes);
      const list = ordered((kids.get(f.id) ?? []).filter(k => !k.hidden));
      list.forEach((k, i) => { if (k.order !== i) nodes.set(k.id, { ...nodes.get(k.id)!, order: i }); });
      place(nodes.get(f.id)!, list.map(k => nodes.get(k.id)!), nodes);
    }
  }
}

/** A child moved inside an auto-layout frame takes the place its new position points at. */
export function reorderMoved(nodes: Nodes, moved: string): void {
  const n = nodes.get(moved);
  const f = n?.parent ? nodes.get(n.parent) : undefined;
  if (!n || !f?.layout) return;
  const row = f.layout.mode === 'row';
  const centre = (k: MindNode) => { const s = sizeOf(k); return row ? k.x + s.w / 2 : k.y + s.h / 2; };
  const siblings = ordered([...nodes.values()].filter(k => k.parent === f.id && k.id !== moved));
  const at = siblings.filter(k => centre(k) < centre(n)).length;
  siblings.splice(at, 0, n);
  siblings.forEach((k, i) => nodes.set(k.id, { ...nodes.get(k.id)!, order: i }));
}

const merge = <T extends object>(a: T | undefined, b: Partial<T> | undefined): T | undefined => b ? { ...a, ...b } as T : a;
function overridden(n: MindNode, o: Override | undefined): MindNode {
  if (!o) return n;
  const next: MindNode = { ...n };
  if (o.text !== undefined) next.text = o.text;
  if (o.hidden !== undefined) { if (o.hidden) next.hidden = true; else delete next.hidden; }
  if (o.ui && next.ui) next.ui = { ...next.ui, ...o.ui };
  if (o.font) next.font = merge(next.font, o.font);
  if (o.shape && next.shape) next.shape = { ...next.shape, ...o.shape };
  if (o.box) next.box = merge(next.box, o.box);
  if (o.style) next.style = merge(next.style, o.style);
  return next;
}

/** The instance a layer is a kept copy in: the nearest frame around it that is an instance. */
export function instanceAround(n: MindNode, nodes: Nodes): MindNode | undefined {
  if (!n.from) return undefined;
  return ancestorsOf(n, nodes).find(a => a.instanceOf);
}

/** Refuses an instance that would contain itself. */
export function checkInstances(nodes: Nodes): void {
  for (const i of nodes.values()) {
    if (!i.instanceOf) continue;
    const c = nodes.get(i.instanceOf);
    if (!c || !isFrame(c) || !c.component) throw new Error(`${i.id}: ${i.instanceOf} is not a component on this board.`);
    if (!isFrame(i)) throw new Error(`${i.id}: an instance is a frame.`);
    if (i.id === c.id || ancestorsOf(i, nodes).some(a => a.id === c.id)) throw new Error(`${i.id}: an instance cannot sit inside its own component.`);
  }
}

/** Every instance's layers, made again from its component with the instance's overrides. Instances
    inside a component are made first, so an instance of it copies what they hold. */
export function syncInstances(nodes: Nodes): void {
  const instances = [...nodes.values()].filter(n => n.instanceOf);
  if (!instances.length) return;
  checkInstances(nodes);
  const inside = (i: MindNode, c: string) => ancestorsOf(i, nodes).some(a => a.id === c);
  // An instance goes after every instance inside its component.
  const done = new Set<string>();
  const queue = [...instances];
  for (let guard = 0; queue.length && guard < instances.length * (MAX_DEPTH + 2); guard++) {
    const i = queue.shift()!;
    const waits = queue.some(o => o.id !== i.id && inside(nodes.get(o.id)!, i.instanceOf!));
    if (waits) { queue.push(i); continue; }
    syncOne(nodes.get(i.id)!, nodes);
    done.add(i.id);
  }
}

function syncOne(i: MindNode, nodes: Nodes): void {
  const c = nodes.get(i.instanceOf!)!;
  const o = i.overrides ?? {};
  const fixedW = i.sizing?.w === 'fixed', fixedH = i.sizing?.h === 'fixed';
  const frame: MindNode = overridden({ ...i, layout: c.layout, box: c.box, style: c.style, mode: i.mode ?? c.mode,
    ...(!fixedW && c.w !== undefined && { w: c.w }), ...(!fixedH && c.h !== undefined && { h: c.h }) }, o[c.id]);
  for (const k of ['layout', 'box', 'style', 'mode'] as const) if (frame[k] === undefined) delete frame[k];
  nodes.set(i.id, frame);
  const made = new Set<string>();
  for (const d of descendantsOf(nodes.values(), c.id)) {
    const id = copyId(i.id, d.id);
    const parent = d.parent === c.id ? i.id : copyId(i.id, d.parent!);
    const { component: _c, instanceOf: _i, overrides: _o, ...rest } = d;
    nodes.set(id, overridden({ ...rest, id, parent, from: d.id }, o[d.id]));
    made.add(id);
  }
  // Layers the component no longer has go from the instance too.
  for (const d of descendantsOf(nodes.values(), i.id)) if (!made.has(d.id)) nodes.delete(d.id);
}

/** A change to a kept copy in an instance, as the override it becomes. */
export function overrideOf(change: Partial<MindNode>): Override | null {
  const o: Override = {};
  if (change.text !== undefined) o.text = change.text;
  if (change.hidden !== undefined) o.hidden = change.hidden;
  if (change.ui) o.ui = change.ui;
  if (change.font) o.font = change.font;
  if (change.shape) o.shape = change.shape;
  if (change.box) o.box = change.box;
  if (change.style) o.style = change.style;
  return Object.keys(o).length ? o : null;
}

/** The variable mode a layer uses: the nearest frame's around it (or its own), else the first. */
export function modeOf(n: MindNode, nodes: Map<string, MindNode>, vars: Variables | undefined): string | undefined {
  if (!vars) return undefined;
  for (const f of [n, ...ancestorsOf(n, nodes)]) if (f.mode && vars.modes.includes(f.mode)) return f.mode;
  return vars.modes[0];
}

/** A paint as a colour: itself, or its variable's value in the mode. Unknown variables give undefined. */
export function resolvePaint(p: string | undefined | null, vars: Variables | undefined, mode: string | undefined): string | undefined {
  if (!p) return undefined;
  if (!p.startsWith('{')) return p;
  const v = vars?.vars[p.slice(1, -1)];
  if (!v) return undefined;
  const value = (mode !== undefined ? v.values[mode] : undefined) ?? v.values[vars!.modes[0]!] ?? Object.values(v.values)[0];
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value) ? value : undefined;
}

/** The variables a layer and what is in it name, by name. */
export function variablesUsed(list: MindNode[]): Set<string> {
  const used = new Set<string>();
  const scan = (v: unknown) => {
    if (typeof v === 'string') { for (const m of v.matchAll(/^\{([a-z][a-z0-9_./-]{0,63})\}$/g)) used.add(m[1]!); }
    else if (v && typeof v === 'object') for (const x of Object.values(v)) scan(x);
  };
  for (const n of list) { scan(n.box); scan(n.shape); scan(n.font); }
  return used;
}
