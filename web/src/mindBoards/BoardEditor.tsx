// A mind board's editor. On the canvas it is a tile in its project's zone (`tile`): it moves and
// zooms with the board, and frames, parts and notes are edited where they are. Expanded, it is a
// dialog with its own zoom, the full-size image view and cutting parts from a screenshot.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { mediaKind } from '../../../shared/chatMedia.ts';
import { edgeKey, mediaUrl, PRESETS, TILE_MAX, TILE_MIN_H, TILE_MIN_W, type BoardComment, type BoardView, type IncomingMedia, type MindNode, type MindPatch, type Placement, type Preset } from '../../../shared/mindBoards.ts';
import type { Region } from '../../../shared/artifacts.ts';
import { absolute, ancestorsOf, aspect, besideFrame, descendantsOf, extentOf, isDesign, isFrame, kindOf, LABEL, partsFrameId, PRESET_TOKENS, sizeOf } from '../../../shared/designBoard.ts';
import { instanceAround, modeOf, resolvePaint } from '../../../shared/designLayers.ts';
import { isLayer, Layer, layerContext, layered, type LayerContext } from './Layers.tsx';
import { trackDrag } from '../canvas/drag.ts';
import { RegionMark, ZoomImage } from '../artifacts/ZoomImage.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { ComponentView, CropView, styleVars } from './DesignParts.tsx';

const bounded = (value: number) => Math.max(0, Math.min(100_000, Math.round(value)));
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
type Draft = { kind: 'name' | 'text' | 'new' | 'frame' | 'part' | 'comment'; value: string; region?: Region; replyTo?: string };
type Mode = 'link' | 'delete' | 'style' | null;
/** A node being moved (its x/y in its frame) or resized, before the save. */
type Live = { id: string; x?: number; y?: number; w?: number; h?: number };
const labelOf = (n: MindNode) => (n.text || n.ui?.label || 'Untitled').split('\n')[0]!;
/** A short random id part; getRandomValues works outside secure contexts too. */
const short = () => [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
const MEDIA = /^(image|video)\//;
const DRAFT_LABEL = { name: 'Board name', frame: 'Frame name', part: 'Name this part', text: 'Text', new: 'Node text', comment: 'Comment' };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('textarea, input');

/** The tile's place on the canvas: its size, and what it asks of the zone around it. */
export interface TileProps {
  width: number;
  height: number;
  /** Open the expanded editor, at an image's full-size view when one is named. */
  onExpand(inspect?: string): void;
  onHide(): void;
  /** The owner's size for the tile, in canvas px; the board pans and zooms inside it. */
  onResize(width: number, height: number): void;
}
const MIN_ZOOM = 0.05, MAX_ZOOM = 4;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

const icon = (d: ReactNode) => <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">{d}</svg>;
const ICONS = {
  frame: icon(<path d="M5 2.5v11M11 2.5v11M2.5 5h11M2.5 11h11" />),
  shape: icon(<rect x="3" y="4" width="10" height="8" rx="1.5" />),
  text: icon(<path d="M3.5 4V3h9v1M8 3v10M6 13h4" />),
  media: icon(<><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="m3 11.5 3.5-3.5 2.5 2.5 1.5-1.5 2.5 2.5" /><circle cx="10.5" cy="6" r="1" /></>),
  undo: icon(<path d="M5.5 4 2.5 7l3 3M3 7h6.5a3.5 3.5 0 0 1 0 7H8" />),
  expand: icon(<path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />),
  hide: icon(<path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4ZM3 13 13 3" />),
};

export function BoardEditor({ initial, root, onClose, tile, inspectFirst }: {
  initial: BoardView; root: string; onClose?(): void; tile?: TileProps; inspectFirst?: string;
}) {
  const [board, setBoard] = useState(initial);
  /** The selection's main layer (what its actions and a double-click act on), and the others with it. */
  const [selected, setPrimary] = useState<string | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const select = (id: string | null) => { setPrimary(id); setOthers([]); };
  /** Everything selected, the main layer last. */
  const selection = selected ? [...others, selected] : [];
  const isSel = (id: string) => id === selected || others.includes(id);
  const multi = others.length > 0 && !!selected;
  /** Several layers being moved together, before the save. */
  const [shift, setShift] = useState<{ ids: Set<string>; dx: number; dy: number } | null>(null);
  /** Space held: a drag anywhere on the board pans it, as in a design tool. */
  const spaceHeld = useRef(false);
  useEffect(() => {
    const set = (on: boolean) => { spaceHeld.current = on; shell.current?.classList.toggle('is-space', on); };
    const down = (e: globalThis.KeyboardEvent) => { if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target)) set(true); };
    const up = (e: globalThis.KeyboardEvent) => { if (e.code === 'Space') set(false); };
    const blur = () => set(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur); };
  }, []);
  /** The box being dragged out to select layers, in board units. */
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [zoom, setZoom] = useState(1);
  const [live, setLive] = useState<Live | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [inspect, setInspect] = useState<MindNode | null>(() => initial.nodes.find(n => n.id === inspectFirst && n.asset) ?? null);
  const [cutting, setCutting] = useState(false);
  const [natural, setNatural] = useState<Record<string, { w: number; h: number }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tileSize, setTileSize] = useState<{ width: number; height: number } | null>(null);
  const [comments, setComments] = useState<BoardComment[]>([]);
  /** The comment thread open beside its pin. */
  const [thread, setThread] = useState<string | null>(null);
  const shell = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const nodes = board.nodes.map(n => n.id === live?.id ? { ...n, ...live }
    : shift?.ids.has(n.id) ? { ...n, x: bounded(n.x + shift.dx), y: bounded(n.y + shift.dy) } : n);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const selectedNode = selected ? byId.get(selected) : undefined;
  const size = (n: MindNode) => sizeOf(n, n.asset ? natural[n.asset] : undefined);
  const at = (n: MindNode) => absolute(n, byId);
  const top = nodes.filter(n => !n.parent || !byId.has(n.parent));
  const childrenOf = (frame: string) => nodes.filter(n => n.parent === frame);
  /** A kept copy in an instance: selectable, changed through its instance, never moved. */
  const isCopy = (n: MindNode) => !!instanceAround(n, byId);
  const extent = extentOf(nodes, size);
  const box = tileSize ?? (tile && { width: tile.width, height: tile.height });
  /** Whether the view still shows the whole board: it then follows the tile's size and the board's. */
  const fitted = useRef(true);
  /** Where to scroll once a zoom has laid out: the board point to keep under a viewport point. */
  const anchor = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  /** The zoom asked for last, ahead of the render that shows it (wheel events come faster). */
  const zoomNow = useRef(zoom);
  /** Whether the board runs past the tile's view, so a drag or a scroll there moves the board, not the canvas. */
  const [overflows, setOverflows] = useState(false);
  function fit() {
    const el = viewport.current;
    if (!el || el.clientWidth < 4 || el.clientHeight < 4) return;
    fitted.current = true; anchor.current = null;
    zoomNow.current = Math.min(1, (el.clientWidth - 4) / extent.w, (el.clientHeight - 4) / extent.h);
    setZoom(zoomNow.current);
    el.scrollTo(0, 0);
  }
  /** The viewport's own CSS pixels per screen pixel (on the canvas the canvas's zoom is between). */
  const local = (el: HTMLElement) => el.offsetWidth / (el.getBoundingClientRect().width || el.offsetWidth || 1);
  /** Zoom keeping the board point under a viewport point (its middle by default) where it is. */
  function zoomTo(next: number, at?: { clientX: number; clientY: number }) {
    const el = viewport.current;
    const z = clampZoom(next), z0 = zoomNow.current, a = anchor.current;
    fitted.current = false;
    if (el) {
      const r = el.getBoundingClientRect(), k = local(el);
      const cx = at ? (at.clientX - r.left) * k : el.clientWidth / 2, cy = at ? (at.clientY - r.top) * k : el.clientHeight / 2;
      // Where the view is, or will be once a zoom still waiting for its render has laid out.
      const left = a ? a.x * z0 - a.cx : el.scrollLeft, top = a ? a.y * z0 - a.cy : el.scrollTop;
      anchor.current = { x: (left + cx) / z0, y: (top + cy) / z0, cx, cy };
    }
    zoomNow.current = z;
    setZoom(z);
  }
  useLayoutEffect(() => {
    const el = viewport.current, a = anchor.current;
    anchor.current = null;
    if (el && a) el.scrollTo(a.x * zoom - a.cx, a.y * zoom - a.cy);
  }, [zoom]);
  useLayoutEffect(() => {
    if (!tile && !(shell.current as HTMLDialogElement | null)?.open) (shell.current as HTMLDialogElement | null)?.showModal();
    fit();
  }, []);
  // On the canvas a fitted board keeps fitting as the tile or the board changes size; once the
  // owner zooms, the view stays where they put it.
  useLayoutEffect(() => { if (tile && fitted.current) fit(); }, [tile && box?.width, tile && box?.height, extent.w, extent.h]);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (el) setOverflows(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  });
  // A pinch (or ⌘/Ctrl and the wheel) over the board zooms the board, not the canvas or the page.
  // A plain wheel scrolls the view natively; on the canvas, only while the board runs past it.
  const wheel = useRef((_: WheelEvent) => {});
  wheel.current = e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); e.stopPropagation();
    const d = Math.max(-25, Math.min(25, e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY));
    zoomTo(zoomNow.current * Math.exp(-d * 0.01), e);
  };
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, [!!inspect]);
  // Any saved change to this board shows here: an agent's, or the owner's in the other view of it.
  useEffect(() => window.canvas?.onMindBoard?.(change => {
    if (change.id !== board.id) return;
    void window.canvas!.readMindBoard(root, board.id).then(next => {
      setBoard(next);
      if (change.by === 'agent' && next.undo) setNotice(`Agent: ${next.undo.summary}`);
      if (selected && !next.nodes.some(n => n.id === selected)) { select(null); setMode(null); }
      else setOthers(v => v.filter(id => next.nodes.some(n => n.id === id)));
    }, () => {});
  }), [board.id, root, selected]);

  // The design tools' "the owner's selection" (docs/design-mcp.md).
  useEffect(() => { window.canvas?.selectMindBoard?.(root, board.id, selection); }, [root, board.id, selection.join('\n')]);
  const loadComments = () => { void window.canvas?.mindBoardComments?.(root, board.id).then(setComments, () => {}); };
  useEffect(loadComments, [root, board.id]);
  useEffect(() => window.canvas?.onMindBoard?.(change => { if (change.id === board.id) loadComments(); }), [root, board.id]);
  async function comment(patch: Parameters<NonNullable<typeof window.canvas>['commentMindBoard']>[2]) {
    setBusy(true); setError('');
    try { setComments(await window.canvas!.commentMindBoard(root, board.id, patch)); setDraft(null); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  function reveal(id: string) {
    if (tile) return;
    requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>(`[data-mind-node="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }
  async function run(work: () => Promise<BoardView>, focus?: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const before = new Set(board.nodes.map(n => n.id));
      const updated = await work();
      setBoard(updated); setDraft(null); setMode(null);
      const next = focus ?? updated.nodes.find(n => !before.has(n.id))?.id;
      if (next && updated.nodes.some(n => n.id === next)) { select(next); reveal(next); }
      else if (selected && !updated.nodes.some(n => n.id === selected)) select(null);
      else setOthers(v => v.filter(id => updated.nodes.some(n => n.id === id)));
    } catch (e) { setError(errorText(e)); } finally {
      setBusy(false); setLive(null); setShift(null); setTarget(null);
      // A control that went away with the change (Remove, Save) leaves focus on the board, so ⌘Z and the arrows still reach it.
      // The browser drops focus from a removed control only as it next paints, so look after that.
      requestAnimationFrame(() => setTimeout(() => {
        const f = document.activeElement;
        if (!f || f === document.body || !f.isConnected || !shell.current?.contains(f)) viewport.current?.focus({ preventScroll: true });
      }));
    }
  }
  const save = (patch: Omit<MindPatch, 'id'>, focus?: string) => run(() => window.canvas!.updateMindBoard(root, { id: board.id, ...patch }), focus);
  const undo = () => { if (board.undo && !busy) void run(() => window.canvas!.undoMindBoard(root, board.id)); };

  /** Screen pixels per board unit: the editor's zoom times, on the canvas, the canvas's. */
  function scale() {
    const r = plane.current?.getBoundingClientRect();
    return r && r.width > 0 ? r.width / extent.w : zoom;
  }
  /** The board point under a screen point. */
  function boardPoint(clientX: number, clientY: number) {
    const r = plane.current!.getBoundingClientRect(), k = scale();
    return { x: (clientX - r.left) / k, y: (clientY - r.top) / k };
  }
  /** The innermost frame a point is in, other than `except` and what is inside it; never a kept copy in an instance. */
  function frameAt(p: { x: number; y: number }, except?: string) {
    const skip = new Set(except ? [except, ...descendantsOf(nodes, except).map(n => n.id)] : []);
    let best: MindNode | undefined, depth = -1;
    for (const f of nodes) {
      if (!isFrame(f) || skip.has(f.id) || isCopy(f)) continue;
      const a = at(f), s = size(f), d = ancestorsOf(f, byId).length;
      if (p.x >= a.x && p.y >= a.y && p.x <= a.x + s.w && p.y <= a.y + s.h && d > depth) { best = f; depth = d; }
    }
    return best;
  }
  /** Where new things go: inside the selected frame, else the middle of what is in view. */
  function placeInView(): Placement {
    const frame = selectedNode && (isFrame(selectedNode) ? selectedNode : selectedNode.parent ? byId.get(selectedNode.parent) : undefined);
    if (frame) return { parent: frame.id, x: 32, y: 32 + LABEL };
    // On the canvas the board grows downward, under what is there.
    if (tile && fitted.current) return nodes.length ? { x: 32, y: bounded(extent.h - 12) } : { x: 32, y: 36 };
    const r = viewport.current!.getBoundingClientRect(), k = scale();
    const p = boardPoint(r.left + r.width / 2 - 120 * k, r.top + r.height / 2 - 80 * k);
    return { x: bounded(p.x), y: bounded(p.y) };
  }
  const openImage = (n: MindNode) => { select(n.id); if (tile) tile.onExpand(n.id); else setInspect(n); };

  /** What a press on layer `n` takes, as a design tool picks: the outermost layer inside its
      top-level frame (a whole screen, not the image in it). Once the owner has gone into a frame
      (double-click, or something in it is selected), the layer at that depth; ⌘-click takes `n`. */
  function pick(n: MindNode, deep = false): MindNode {
    if (deep) return n;
    const chain = [...ancestorsOf(n, byId)].reverse().concat(n);
    if (chain.length < 2) return n;
    const current = selected ? byId.get(selected) : undefined;
    // Inside the selection's frame: the layer in the chain that is the selection's sibling.
    const level = current?.parent ? chain.findIndex(c => c.parent === current.parent) : -1;
    return chain[level > 0 ? level : 1]!;
  }
  /** The layer a press would take, outlined while the pointer is over it. */
  const hovered = useRef<Element | null>(null);
  function hover(id: string | null) {
    const el = id ? shell.current?.querySelector(`[data-mind-node="${CSS.escape(id)}"]`) ?? null : null;
    if (el === hovered.current) return;
    hovered.current?.classList.remove('is-pick-hover');
    el?.classList.add('is-pick-hover');
    hovered.current = el;
  }
  /** A double-click goes one frame deeper toward the layer under the pointer, then edits its text. */
  function drill(n: MindNode) {
    const chain = [...ancestorsOf(n, byId)].reverse().concat(n);
    const i = chain.findIndex(c => c.id === selected);
    const next = i >= 0 && i < chain.length - 1 ? chain[i + 1]! : pick(n);
    if (next.id === selected && (next.kind === 'text' || isFrame(next))) editText(next);
    else { select(next.id); setMode(null); }
  }

  /** Shift-click: adds a layer to the selection, or takes it out. */
  function toggle(id: string) {
    if (busy || draft) return;
    const now = isSel(id) ? selection.filter(x => x !== id) : [...selection, id];
    setPrimary(now.at(-1) ?? null); setOthers(now.slice(0, -1)); setMode(null);
  }
  /** The selected layers that move: never a kept copy in an instance, nor one inside another selected layer. */
  function movable(): string[] {
    const ids = new Set(selection);
    return selection.filter(id => {
      const n = byId.get(id);
      return n && !isCopy(n) && !ancestorsOf(n, byId).some(a => ids.has(a.id));
    });
  }
  const moveAll = (ids: string[], dx: number, dy: number) => save({ nodes: ids.map(id => {
    const n = byId.get(id)!;
    return { id, x: bounded(n.x + dx), y: bounded(n.y + dy) };
  }) });

  function choose(n: MindNode) {
    if (busy || draft) return;
    if (mode === 'link' && selected && selected !== n.id) {
      const e = { from: selected, to: n.id };
      const connected = board.connections.some(link => edgeKey(link) === edgeKey(e));
      void save(connected ? { disconnect: [e] } : { connect: [e] });
    } else { select(n.id); if (mode !== 'link' || selected === n.id) setMode(null); }
  }
  function move(n: MindNode, e: PointerEvent<HTMLElement>) {
    if (e.button || spaceHeld.current || busy || draft || mode === 'link') return;
    e.stopPropagation();
    if (multi && isSel(n.id)) {
      // A selected layer among several moves them all.
      e.preventDefault();
      const ids = movable(), k = scale();
      if (!ids.length) return;
      trackDrag(e.nativeEvent, e.currentTarget, {
        frameMoves: true,
        onMove: (dx, dy) => setShift({ ids: new Set(ids), dx: dx / k, dy: dy / k }),
        onDrop: (dx, dy) => { setShift({ ids: new Set(ids), dx: dx / k, dy: dy / k }); void moveAll(ids, dx / k, dy / k); },
        onCancel: () => setShift(null),
      });
      return;
    }
    if (isCopy(n)) { select(n.id); return; }
    select(n.id); if (mode) setMode(null);
    // Keys (arrows, ⌘Z, Escape) then go to the board, as after a click on a card. Cancelling the
    // press stops the browser moving focus back to the page on the mousedown that follows.
    e.preventDefault();
    const holder = shell.current?.querySelector<HTMLElement>(`[data-mind-node="${CSS.escape(n.id)}"]`) ?? null;
    (holder?.classList.contains('ly') ? holder : holder?.querySelector<HTMLElement>(':scope > button') ?? null)?.focus({ preventScroll: true });
    const k = scale();
    const position = (dx: number, dy: number) => ({ id: n.id, x: bounded(n.x + dx / k), y: bounded(n.y + dy / k) });
    const centre = (p: { x: number; y: number }) => {
      const base = n.parent && byId.get(n.parent) ? at(byId.get(n.parent)!) : { x: 0, y: 0 };
      const s = size(n);
      return { x: base.x + p.x + s.w / 2, y: base.y + p.y + s.h / 2 };
    };
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true,
      onMove: (dx, dy) => {
        const p = position(dx, dy);
        setLive(p);
        if ((!isFrame(n) || n.parent) && isDesign(n)) setTarget(frameAt(centre(p), n.id)?.id ?? null);
      },
      onDrop: (dx, dy) => {
        const p = position(dx, dy);
        setLive(p);
        if ((isFrame(n) && !n.parent) || !isDesign(n)) { void save({ nodes: [p] }, n.id); return; }
        // A part let go over another frame, or outside every frame, moves there.
        const c = centre(p), s = size(n);
        const frame = frameAt(c, n.id);
        const into = frame?.id ?? null;
        if (into === (n.parent ?? null)) { void save({ nodes: [p] }, n.id); return; }
        const origin = frame ? at(frame) : { x: 0, y: 0 };
        const x = bounded(c.x - s.w / 2 - origin.x), y = bounded(c.y - s.h / 2 - origin.y);
        void save({ nodes: [{ id: n.id, x, y, parent: into }] }, n.id);
      },
      onCancel: () => { setLive(null); setTarget(null); },
    });
  }
  function resize(n: MindNode, e: PointerEvent<HTMLElement>) {
    if (e.button || busy || draft) return;
    e.stopPropagation();
    const start = size(n), ratio = n.asset ? aspect(n, natural[n.asset]) : null, k = scale();
    const next = (dx: number, dy: number) => {
      const w = Math.max(24, Math.round(start.w + dx / k));
      return { id: n.id, w, h: ratio ? Math.max(8, Math.round(w / ratio)) : Math.max(16, Math.round(start.h + dy / k)) };
    };
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true, onMove: (dx, dy) => setLive(next(dx, dy)),
      onDrop: (dx, dy) => { const s = next(dx, dy); setLive(s); void save({ nodes: [{ id: n.id, w: s.w, h: ratio ? null : s.h }] }, n.id); },
      onCancel: () => setLive(null),
    });
  }
  /** The tile's right edge, bottom edge or corner: its size on the canvas, in canvas pixels. A
      fitted board keeps fitting it; a zoomed one stays put and shows more or less of itself. */
  function resizeTile(e: PointerEvent<HTMLElement>, axes: 'x' | 'y' | 'xy') {
    if (e.button || !tile) return;
    e.stopPropagation(); e.preventDefault();
    const el = shell.current!;
    const k = el.getBoundingClientRect().width / el.offsetWidth || 1;
    const next = (dx: number, dy: number) => ({
      width: axes === 'y' ? tile.width : Math.max(TILE_MIN_W, Math.min(TILE_MAX, Math.round(tile.width + dx / k))),
      height: axes === 'x' ? tile.height : Math.max(TILE_MIN_H, Math.min(TILE_MAX, Math.round(tile.height + dy / k))),
    });
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true, onMove: (dx, dy) => setTileSize(next(dx, dy)),
      onDrop: (dx, dy) => { const s = next(dx, dy); setTileSize(s); tile.onResize(s.width, s.height); },
      onCancel: () => setTileSize(null),
    });
  }
  useEffect(() => { setTileSize(null); }, [tile?.width, tile?.height]);
  function keys(n: MindNode, e: KeyboardEvent<HTMLElement>) {
    if (!ARROWS.includes(e.key) || mode === 'link' || busy) return;
    e.preventDefault(); e.stopPropagation();
    const step = e.shiftKey ? 32 : 8;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (multi && isSel(n.id) && !e.altKey) { void moveAll(movable(), dx, dy); return; }
    if (e.altKey && isDesign(n)) {
      const s = size(n), ratio = n.asset ? aspect(n, natural[n.asset]) : null;
      void save({ nodes: [{ id: n.id, w: Math.max(24, s.w + dx), h: ratio ? null : Math.max(16, s.h + dy) }] }, n.id);
    } else void save({ nodes: [{ id: n.id, x: bounded(n.x + dx), y: bounded(n.y + dy) }] }, n.id);
  }
  /** Space and a drag, or the middle button, pans the board from anywhere on it, as in a design
      tool; a plain drag on empty space draws a selection box instead (boxSelect). */
  function pan(e: PointerEvent<HTMLElement>, inFrame = false) {
    // On the canvas, a tile whose whole board is in view leaves it to the canvas.
    if ((tile && !overflows) || !(spaceHeld.current || e.button === 1)) return;
    if (!spaceHeld.current && (e.target as HTMLElement).closest('.mb-pin-wrap, .mb-resize')) return;
    e.preventDefault();
    if (inFrame) e.stopPropagation();
    const el = viewport.current!;
    const x = el.scrollLeft, y = el.scrollTop, k = local(el);
    trackDrag(e.nativeEvent, e.currentTarget, { frameMoves: true, onMove: (dx, dy) => el.scrollTo(x - dx * k, y - dy * k), onDrop: () => {} });
  }
  /** Escape steps back one level; false when there is nothing left to step back from on the canvas. */
  function back(): boolean {
    if (busy) return true;
    if (draft) setDraft(null);
    else if (cutting) setCutting(false);
    else if (inspect) setInspect(null);
    else if (thread) setThread(null);
    else if (mode) setMode(null);
    else if (multi) select(null);
    else if (selectedNode?.parent && byId.has(selectedNode.parent)) select(selectedNode.parent);
    else if (selected) select(null);
    else if (onClose) onClose();
    else return false;
    return true;
  }
  function finishDraft() {
    if (busy || !draft?.value.trim()) return;
    const value = draft.value.trim();
    if (draft.kind === 'name') void save({ name: value });
    else if (draft.kind === 'comment') void comment({ add: [{ text: value, ...(draft.replyTo ? { replyTo: draft.replyTo } : selected ? { node: selected } : {}) }] });
    else if (draft.kind === 'frame') {
      const id = 'frame-' + short();
      const p = placeInView();
      void save({ nodes: [{ id, kind: 'frame', text: value, ...(p.parent ? {} : { x: p.x, y: p.y }) }] }, id);
    } else if (draft.kind === 'part' && inspect?.asset && draft.region) {
      // A cut part goes in a frame beside its screenshot, laid out with the parts cut before it.
      const image = byId.get(inspect.id) ?? inspect;
      const frame = partsFrameId(image.id);
      const id = 'part-' + short();
      const home = image.parent ? byId.get(image.parent) : undefined;
      const beside = home ? besideFrame(board, home) : { x: at(image).x + size(image).w + 96, y: at(image).y };
      void save({
        nodes: [...byId.has(frame) ? [] : [{ id: frame, kind: 'frame' as const, text: `Parts of ${labelOf(image)}`, ...beside }],
          { id, text: value, parent: frame, source: { asset: inspect.asset }, crop: draft.region, x: 0, y: 99_999 }],
        arrange: [{ frame }],
      }, id);
    } else {
      const id = draft.kind === 'new' ? 'text-' + short() : selected!;
      void save({ nodes: [{ id, text: value, ...(draft.kind === 'new' && placeInView()) }] }, id);
    }
  }
  function addShape() {
    const id = 'rect-' + short();
    const p = placeInView();
    void save({ nodes: [{ id, kind: 'shape', shape: { type: 'rect', fill: '#d9d9d9', radius: 8 }, w: 120, h: 80, ...p }] }, id);
  }
  function addInstance(component: MindNode) {
    let id = `${component.id.slice(0, 50)}-i-${short()}`;
    while (byId.has(id)) id = `${component.id.slice(0, 50)}-i-${short()}`;
    const place = component.parent ? { parent: component.parent, x: component.x + 24, y: component.y + 24 } : besideFrame(board, component);
    void save({ nodes: [{ id, kind: 'frame', instanceOf: component.id, text: `${labelOf(component)}`, ...place }] }, id);
  }
  function variant(frame: MindNode, preset: Preset) {
    let id = `${preset}-${short()}`;
    while (byId.has(id)) id = `${preset}-${short()}`;
    void save({ variants: [{ from: frame.id, id, style: { preset } }] }, id);
  }
  async function bring(files: File[], place: Placement) {
    const media = files.filter(f => MEDIA.test(f.type));
    if (!media.length) { setError('Paste or drop images or videos.'); return; }
    const incoming: IncomingMedia[] = await Promise.all(media.map(async f => ({ name: f.name || 'Pasted image', data: new Uint8Array(await f.arrayBuffer()) })));
    await run(() => window.canvas!.importMindBoardMedia(root, board.id, incoming, place));
  }
  /** A drag on empty space draws a box; the layers it touches are selected (with Shift, added).
      Inside a frame's empty space it takes that frame's layers, else the board's top-level ones.
      Taken natively, so the canvas never starts a pan from it. */
  const boxSelect = useRef((_: globalThis.PointerEvent) => {});
  boxSelect.current = e => {
    if (e.button || spaceHeld.current || busy || draft || inspect || mode === 'link' || !(e.target instanceof Element)) return;
    const t = e.target;
    const body = t.closest('.mb-frame-body');
    const empty = body ? t === body : !!viewport.current?.contains(t) && !t.closest('[data-mind-node], [data-no-pan]:not(.mb-viewport), .mb-pin-wrap');
    if (!empty) return;
    e.preventDefault(); e.stopPropagation();
    // Shift keeps what is selected and adds what the box touches.
    const base = e.shiftKey ? selection : [];
    const within = body?.closest('[data-mind-node]')?.getAttribute('data-mind-node') ?? null;
    // An empty frame moves from anywhere on it.
    if (within && !nodes.some(n => n.parent === within)) return;
    const pool = nodes.filter(n => !n.hidden && (within ? n.parent === within : !n.parent || !byId.has(n.parent)));
    const start = boardPoint(e.clientX, e.clientY), k = scale();
    const boxAt = (dx: number, dy: number) => {
      const x2 = start.x + dx / k, y2 = start.y + dy / k;
      return { x: Math.min(start.x, x2), y: Math.min(start.y, y2), w: Math.abs(x2 - start.x), h: Math.abs(y2 - start.y) };
    };
    const take = (b: { x: number; y: number; w: number; h: number }) => {
      setMarquee(b);
      const touched = pool.filter(n => { const a = at(n), z = size(n); return a.x < b.x + b.w && a.x + z.w > b.x && a.y < b.y + b.h && a.y + z.h > b.y; }).map(n => n.id);
      const hits = [...base.filter(id => !touched.includes(id)), ...touched];
      setPrimary(hits.at(-1) ?? null); setOthers(hits.slice(0, -1)); setMode(null);
    };
    trackDrag(e, viewport.current!, {
      onMove: (dx, dy) => take(boxAt(dx, dy)),
      onDrop: (dx, dy) => { take(boxAt(dx, dy)); setMarquee(null); },
      onCancel: () => setMarquee(null),
    });
  };
  useEffect(() => {
    const el = shell.current;
    if (!el) return;
    const down = (e: globalThis.PointerEvent) => boxSelect.current(e);
    el.addEventListener('pointerdown', down);
    return () => el.removeEventListener('pointerdown', down);
  }, []);
  // Pastes and drops are taken natively, before the canvas's own image import sees them.
  const arrivals = useRef({ paste: (_: ClipboardEvent) => {}, drop: (_: DragEvent) => {} });
  arrivals.current = {
    paste: e => {
      if (draft || inspect || busy || isTyping(e.target)) return;
      const files = [...e.clipboardData?.files ?? []];
      if (!files.length) return;
      e.preventDefault(); e.stopPropagation();
      void bring(files, placeInView());
    },
    drop: e => {
      const files = [...e.dataTransfer?.files ?? []];
      if (!files.length) return;
      e.preventDefault(); e.stopPropagation();
      if (busy || draft || inspect) return;
      const p = boardPoint(e.clientX, e.clientY);
      const frame = frameAt(p);
      void bring(files, frame ? { parent: frame.id, x: bounded(p.x - frame.x), y: bounded(p.y - frame.y) } : { x: bounded(p.x), y: bounded(p.y) });
    },
  };
  useEffect(() => {
    const el = shell.current;
    if (!el) return;
    const paste = (e: ClipboardEvent) => arrivals.current.paste(e);
    const drop = (e: DragEvent) => arrivals.current.drop(e);
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } };
    el.addEventListener('paste', paste);
    el.addEventListener('drop', drop);
    el.addEventListener('dragover', over);
    return () => { el.removeEventListener('paste', paste); el.removeEventListener('drop', drop); el.removeEventListener('dragover', over); };
  }, []);
  function learn(n: MindNode, img: HTMLImageElement) {
    if (n.media || !n.asset || natural[n.asset] || !img.naturalWidth) return;
    setNatural(v => ({ ...v, [n.asset!]: { w: img.naturalWidth, h: img.naturalHeight } }));
  }
  // Node handles stay enabled while a save runs, so focus (and the next arrow key) stays on them;
  // the handlers themselves ignore input until it is done.
  const editText = (n: MindNode) => { if (mode !== 'link' && !busy) { select(n.id); setDraft({ kind: 'text', value: n.text }); } };

  /** An original mind-board card: a header to drag, its media and its words. */
  function note(n: MindNode) {
    const url = n.asset && mediaUrl(root, board.id, n.asset);
    const video = n.asset && mediaKind(n.asset) === 'video';
    const s = size(n);
    const linked = selected && board.connections.some(e => edgeKey(e) === edgeKey({ from: selected, to: n.id }));
    return <article key={n.id} data-mind-node={n.id} data-no-pan="" className={'mb-node' + (isSel(n.id) ? ' is-selected' : '')}
      style={{ left: n.x, top: n.y, width: s.w, height: s.h }}>
      <button className="mb-handle" disabled={!!draft} aria-pressed={isSel(n.id)} aria-label={'Select ' + (n.text || n.id)}
        title="Drag or use the arrow keys to move · Select for actions" onPointerDown={e => move(n, e)} onClick={() => choose(n)} onKeyDown={e => keys(n, e)}>
        <span aria-hidden="true">⠿</span>{url ? video ? 'Video' : 'Image' : 'Text'}
        {mode === 'link' && selected !== n.id && <b>{linked ? 'Disconnect' : 'Connect'}</b>}
      </button>
      {url && (video ? <video controls preload="metadata" aria-label={n.text} src={url} onFocus={() => { if (mode !== 'link' && !draft) select(n.id); }} onError={() => setError('This video format could not be played.')} />
        : <button className="mb-image" aria-label={'Open image ' + n.text} onClick={() => { if (mode === 'link') choose(n); else openImage(n); }}>
          <img src={url} alt={n.text} loading="lazy" draggable={false} onLoad={e => learn(n, e.currentTarget)} /></button>)}
      <button className={'mb-words' + (url ? ' is-caption' : '')} disabled={busy || !!draft} onClick={() => choose(n)}
        onDoubleClick={() => editText(n)}>{n.text || 'Untitled'}</button>
    </article>;
  }
  /** A design node: its name above it, then the component, region, image or text itself. */
  function part(n: MindNode, frame?: MindNode) {
    const s = size(n);
    const url = n.asset && mediaUrl(root, board.id, n.asset);
    const video = n.asset && mediaKind(n.asset) === 'video';
    const linked = selected && board.connections.some(e => edgeKey(e) === edgeKey({ from: selected, to: n.id }));
    const kind = n.ui ? n.ui.type : n.crop ? 'region' : url ? video ? 'video' : 'image' : 'text';
    return <div key={n.id} data-mind-node={n.id} data-no-pan="" className={`mb-part is-${kind}` + (isSel(n.id) ? ' is-selected' : '')}
      style={{ left: n.x, top: n.y, width: s.w, height: s.h, ...styleVars(n.style) }}>
      <button className="mb-part-label" disabled={!!draft} aria-pressed={isSel(n.id)}
        aria-label={`${labelOf(n)}, ${n.crop ? 'image region' : kind}${frame ? ' in ' + labelOf(frame) : ''}`}
        title={n.ui?.ref ? `From ${n.ui.ref}` : n.crop ? 'A region of an image: pixels, not layers' : 'Drag to move · arrow keys move, Alt+arrows resize'}
        onPointerDown={e => { if (!e.shiftKey) move(n, e); }} onClick={e => e.shiftKey ? toggle(n.id) : choose(n)} onKeyDown={e => keys(n, e)} onDoubleClick={() => editText(n)}>
        {labelOf(n)}{n.crop && <small> · region</small>}{mode === 'link' && selected !== n.id && <b>{linked ? ' · Disconnect' : ' · Connect'}</b>}
      </button>
      <div className="mb-part-body" onPointerDown={e => { if (!e.shiftKey) move(n, e); }} onClick={e => e.shiftKey ? toggle(n.id) : choose(n)}
        onDoubleClick={() => { if (url && !video && mode !== 'link') openImage(n); }}>
        {n.ui ? <ComponentView ui={n.ui} />
          : n.crop && url ? <CropView src={url} crop={n.crop} alt={labelOf(n)} />
          : url ? video ? <video controls preload="metadata" aria-label={n.text} src={url} />
            : <img src={url} alt={labelOf(n)} loading="lazy" draggable={false} onLoad={e => learn(n, e.currentTarget)} />
          : <span className="dc dc-text">{n.text}</span>}
      </div>
      {selected === n.id && !multi && !busy && <span className="mb-resize" aria-hidden="true" title="Resize" onPointerDown={e => resize(n, e)} />}
    </div>;
  }
  /** Layers (Layers.tsx) with what selects, moves and edits them. */
  const layerCtx: LayerContext = {
    ...layerContext(root, board, nodes), natural, onImage: learn,
    props: n => ({
      'data-mind-node': n.id, 'data-no-pan': '', tabIndex: draft ? -1 : 0, role: 'button',
      'aria-pressed': isSel(n.id),
      'aria-label': `${labelOf(n)}, ${kindOf(n)}${isCopy(n) ? ', in an instance' : ''}`,
      title: isCopy(n) ? 'Part of an instance: edit its text or hide it; the component sets the rest' : undefined,
      className: (isSel(n.id) ? 'is-selected' : '') + (isCopy(n) ? ' is-instance-copy' : '') + (target === n.id ? ' is-target' : ''),
      onPointerDown: e => { if (!e.shiftKey && (e.target as HTMLElement).closest('[data-mind-node]') === e.currentTarget) move(pick(n, e.metaKey || e.ctrlKey), e); },
      onPointerOver: e => { if ((e.target as HTMLElement).closest('[data-mind-node]') === e.currentTarget) hover(pick(n, e.metaKey || e.ctrlKey).id); },
      onClick: e => {
        if ((e.target as HTMLElement).closest('[data-mind-node]') !== e.currentTarget) return;
        e.stopPropagation();
        const p = pick(n, e.metaKey || e.ctrlKey);
        if (e.shiftKey && mode !== 'link') toggle(p.id); else choose(p);
      },
      onKeyDown: e => { if (e.target === e.currentTarget) keys(n, e); },
      onDoubleClick: e => { if ((e.target as HTMLElement).closest('[data-mind-node]') === e.currentTarget && mode !== 'link' && !busy) { e.stopPropagation(); drill(n); } },
    }),
  };
  /** A layered frame's own paint, from its box and the board's variables. */
  function framePaint(f: MindNode): CSSProperties {
    const mode = modeOf(f, byId, board.variables), paint = (v?: string) => resolvePaint(v, board.variables, mode);
    const b = f.box, st: CSSProperties = {};
    if (b?.fill && paint(b.fill)) st.background = paint(b.fill);
    if (b?.stroke && paint(b.stroke)) st.boxShadow = `inset 0 0 0 ${b.strokeWidth ?? 1}px ${paint(b.stroke)}`;
    if (b?.radius !== undefined) st.borderRadius = b.radius;
    if (b?.opacity !== undefined) st.opacity = b.opacity;
    return st;
  }
  /** Where a comment thread's pin sits: at its layer's top right corner, or at its place. */
  function pinAt(c: BoardComment): { x: number; y: number } | null {
    const n = c.node ? byId.get(c.node) : undefined;
    if (n) { const a = at(n); return { x: a.x + size(n).w - 10, y: Math.max(0, a.y - 10) }; }
    return c.x !== undefined && c.y !== undefined ? { x: c.x, y: c.y } : null;
  }
  function pins() {
    const open = comments.filter(c => !c.replyTo && !c.resolved);
    return open.map(c => {
      const p = pinAt(c);
      if (!p) return null;
      const replies = comments.filter(r => r.replyTo === c.id);
      const showing = thread === c.id;
      // Near the board's right or bottom edge the thread opens the other way, so it stays in view.
      const flip = (p.x + 260 > extent.w ? ' is-left' : '') + (p.y + 160 > extent.h ? ' is-up' : '');
      return <div key={c.id} className={'mb-pin-wrap' + flip} data-no-pan="" style={{ left: p.x, top: p.y }}>
        <button className={'mb-pin' + (showing ? ' is-open' : '')} aria-expanded={showing} aria-label={`Comment thread, ${replies.length + 1} ${replies.length ? 'comments' : 'comment'}`}
          onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setThread(showing ? null : c.id); }}>
          {icon(<path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" />)}<span>{replies.length + 1}</span></button>
        {showing && <div className="mb-thread" role="dialog" aria-label="Comment thread" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
          {[c, ...replies].map(m => <p key={m.id}><b>{m.by === 'agent' ? 'Agent' : 'You'}</b> {m.text}</p>)}
          <div className="mb-thread-actions">
            <button disabled={busy || !!draft} onClick={() => setDraft({ kind: 'comment', value: '', replyTo: c.id })}>Reply</button>
            <button disabled={busy} onClick={() => { setThread(null); void comment({ resolve: [c.id] }); }}>Resolve</button>
          </div>
        </div>}
      </div>;
    });
  }
  function frameView(f: MindNode) {
    const s = size(f);
    const kids = childrenOf(f.id);
    const source = f.from ? byId.get(f.from) : undefined;
    const about = [f.component && 'component', f.instanceOf && `instance of ${labelOf(byId.get(f.instanceOf) ?? f)}`, f.layout && `auto layout`,
      f.style?.name && `${f.style.name} style`, f.from && !f.instanceOf && `variant of ${source ? labelOf(source) : f.from}`].filter(Boolean).join(' · ');
    const paint = layered(f) ? framePaint(f) : {};
    return <section key={f.id} data-mind-node={f.id} data-no-pan={tile && !overflows && kids.length ? undefined : ''} className={'mb-frame' + (layered(f) ? ' is-layered' : '') + (isSel(f.id) ? ' is-selected' : '') + (target === f.id ? ' is-target' : '')}
      style={{ left: f.x, top: f.y, width: s.w, height: s.h, ...styleVars(f.style), ...paint }} aria-label={'Frame ' + labelOf(f)}>
      <button className="mb-frame-label" disabled={!!draft} aria-pressed={isSel(f.id)} aria-label={`Frame ${labelOf(f)}, ${kids.length} parts`}
        onPointerDown={e => { if (!e.shiftKey) move(f, e); }} onClick={e => e.shiftKey ? toggle(f.id) : choose(f)} onKeyDown={e => keys(f, e)} onDoubleClick={() => editText(f)}>
        {labelOf(f)}{about && <small>{about}</small>}
      </button>
      <div className="mb-frame-body" onPointerOver={e => { if (e.target === e.currentTarget) hover(f.id); }}
        onPointerDown={e => { if (e.target === e.currentTarget) { if (spaceHeld.current || e.button === 1) pan(e, true); else move(f, e); } }} onClick={e => { if (e.target === e.currentTarget && !e.shiftKey) choose(f); }}>
        {kids.length === 0 && <span className="mb-frame-empty">Drop components or screenshots here</span>}
        {layered(f) ? kids.filter(c => !c.hidden).map(c => <Layer key={c.id} n={c} ctx={layerCtx} />) : kids.map(c => isLayer(c, byId) ? <Layer key={c.id} n={c} ctx={layerCtx} /> : part(c, f))}
      </div>
      {selected === f.id && !multi && !busy && <span className="mb-resize" aria-hidden="true" title="Resize" onPointerDown={e => resize(f, e)} />}
    </section>;
  }

  const inspected = inspect && (byId.get(inspect.id) ?? inspect);
  // The parts cut from this image; copies in style variants share their regions.
  const cuts = inspected ? board.nodes.filter(n => n.crop && !n.from && n.asset === inspected.asset) : [];
  const frameSelected = selectedNode && isFrame(selectedNode) ? selectedNode : undefined;
  /** A tool: an icon on the canvas, a word in the expanded editor. `name` is what assistive tech reads. */
  const tool = (label: string, glyph: ReactNode, act: () => void, disabled = false, title = label, name = label) => tile
    ? <button className="mb-icon" aria-label={name} title={title} disabled={disabled} onClick={act}>{glyph}</button>
    : <button disabled={disabled} title={title === label ? undefined : title} aria-label={name === label ? undefined : name} onClick={act}>{label}</button>;
  const undoTitle = board.undo ? `Undo: ${board.undo.summary}${board.undo.by === 'agent' ? ' (agent)' : ''} · ⌘Z` : 'Nothing to undo';
  const tools = <>
    {tool(tile ? 'New frame' : '＋ Frame', ICONS.frame, () => { setDraft({ kind: 'frame', value: '' }); setMode(null); }, busy || !!draft)}
    {tool(tile ? 'New text' : '＋ Text', ICONS.text, () => { setDraft({ kind: 'new', value: '' }); setMode(null); }, busy || !!draft)}
    {tool(tile ? 'New shape' : '＋ Shape', ICONS.shape, addShape, busy || !!draft, 'Add a rectangle (an agent can make it any shape)')}
    {tool('Add media…', ICONS.media, () => void run(() => window.canvas!.pickMindBoardMedia(root, board.id, placeInView())), busy || !!draft, 'Add images or videos (or paste, or drop them here)')}
    {tool('Undo', ICONS.undo, undo, busy || !!draft || !board.undo, undoTitle, board.undo ? `Undo ${board.undo.summary}` : 'Undo')}
  </>;
  const contextual = draft || mode || selectedNode;
  const zoomControls = <div className="mb-zoom" data-no-pan="" role="group" aria-label="Board zoom">
    <button aria-label="Zoom out" title="Zoom out (pinch, or ⌘ and scroll)" onClick={() => zoomTo(zoomNow.current / 1.25)}>−</button>
    <button title="Actual size" aria-label={`Zoom ${Math.round(zoom * 100)}%, show at actual size`} onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
    <button aria-label="Zoom in" title="Zoom in (pinch, or ⌘ and scroll)" onClick={() => zoomTo(zoomNow.current * 1.25)}>＋</button>
    <button title="Show the whole board" onClick={fit}>Fit</button></div>;
  const footer = draft ? <form className="mb-draft" data-no-pan="" onSubmit={e => { e.preventDefault(); finishDraft(); }}>
    <label>{DRAFT_LABEL[draft.kind]}
      <textarea key={draft.kind} autoFocus rows={!tile && (draft.kind === 'new' || draft.kind === 'text') ? 3 : 1} value={draft.value} maxLength={draft.kind === 'name' ? 100 : 4000}
        onChange={e => setDraft({ ...draft, value: e.target.value })} onKeyDown={e => { if (e.key === 'Enter' && (!['new', 'text'].includes(draft.kind) || e.metaKey || e.ctrlKey)) { e.preventDefault(); finishDraft(); } }} />
    </label><button disabled={busy || !draft.value.trim()}>Save</button><button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
  </form> : inspect ? <span>{cutting ? 'Drag over the image to cut out a part. A part is a region of pixels with your name for it.' : `${cuts.length} ${cuts.length === 1 ? 'part' : 'parts'} cut from this image`}</span> : <>
    {mode === 'link' ? <><span>Select another node to connect or disconnect.</span><button disabled={busy} onClick={() => setMode(null)}>Cancel</button></>
    : mode === 'delete' && multi ? <><span>Remove {selection.length} layers and what is in them?</span>
      <button disabled={busy} onClick={() => void save({ removeNodes: selection })}>Remove</button><button onClick={() => setMode(null)}>Cancel</button></>
    : multi ? <><span>{selection.length} layers selected</span>
      <button disabled={busy} onClick={() => setMode('delete')}>Delete</button></>
    : mode === 'delete' && selectedNode ? <><span>{isCopy(selectedNode) ? `Hide “${labelOf(selectedNode)}” in this instance?` : isFrame(selectedNode) ? `Remove “${labelOf(selectedNode)}” and its ${childrenOf(selectedNode.id).length} parts?` : `Remove “${labelOf(selectedNode)}” and its connections?`}</span>
      <button disabled={busy} onClick={() => void save({ removeNodes: [selectedNode.id] })}>Remove</button><button onClick={() => setMode(null)}>Cancel</button></>
    : mode === 'style' && frameSelected ? <><span>New style beside “{labelOf(frameSelected)}”:</span>
      {PRESETS.map(p => <button key={p} className="mb-swatch" disabled={busy} onClick={() => variant(frameSelected, p)}
        style={{ ['--sw-a' as string]: PRESET_TOKENS[p].canvas, ['--sw-b' as string]: PRESET_TOKENS[p].accent }}><i aria-hidden="true" />{PRESET_TOKENS[p].name}</button>)}
      <button disabled={busy} onClick={() => setMode(null)}>Cancel</button></>
    : selectedNode ? <><button disabled={busy} onClick={() => setDraft({ kind: 'text', value: selectedNode.text })}>{frameSelected ? 'Rename frame' : 'Edit text'}</button>
      {frameSelected && !isCopy(frameSelected) && <>
        {!frameSelected.layout && <button disabled={busy || childrenOf(frameSelected.id).length === 0} onClick={() => void save({ arrange: [{ frame: frameSelected.id }] }, frameSelected.id)}>Arrange</button>}
        {!frameSelected.instanceOf && <button aria-pressed={!!frameSelected.layout} disabled={busy} title="Lay out what is in it in a row or a column, as auto layout does"
          onClick={() => void save({ nodes: [{ id: frameSelected.id, layout: frameSelected.layout ? null : { mode: 'column', gap: 12, padding: 16 } }] }, frameSelected.id)}>Auto layout</button>}
        {frameSelected.layout && !frameSelected.instanceOf && <button disabled={busy} onClick={() => void save({ nodes: [{ id: frameSelected.id, layout: { mode: frameSelected.layout!.mode === 'row' ? 'column' : 'row' } }] }, frameSelected.id)}>
          {frameSelected.layout.mode === 'row' ? 'Column' : 'Row'}</button>}
        {!frameSelected.instanceOf && <button aria-pressed={!!frameSelected.component} disabled={busy} title="A component's instances follow it"
          onClick={() => void save({ nodes: [{ id: frameSelected.id, component: frameSelected.component ? null : {} }] }, frameSelected.id)}>Component</button>}
        {frameSelected.component && <button disabled={busy} onClick={() => addInstance(frameSelected)}>Add instance</button>}
        {frameSelected.instanceOf && <button disabled={busy} title="Keep its layers as its own; it no longer follows the component" onClick={() => void save({ nodes: [{ id: frameSelected.id, instanceOf: null }] }, frameSelected.id)}>Detach</button>}
        {!frameSelected.parent && <button disabled={busy || childrenOf(frameSelected.id).length === 0} onClick={() => setMode('style')}>New style…</button>}</>}
      <button disabled={busy} onClick={() => setDraft({ kind: 'comment', value: '' })}>Comment</button>
      {!frameSelected && <button disabled={busy || nodes.length < 2} onClick={() => setMode('link')}>Connections</button>}
      <button disabled={busy} onClick={() => setMode('delete')}>Delete</button></>
    : <span>{nodes.length} {nodes.length === 1 ? 'node' : 'nodes'} · {board.connections.length} {board.connections.length === 1 ? 'connection' : 'connections'} · Drag to select · Space-drag to pan</span>}
    {!tile && <><span className="mb-spacer" />{zoomControls}</>}
  </>;

  const content = <>
    <header className="mb-head" data-no-pan="">
      {tile ? <button className="mb-title" onClick={() => tile.onExpand()} title="Open the full editor">
        <small>Mind board</small><b>{board.name}</b></button>
      : <><div><small>Mind board</small><h2 title={board.name}>{board.name}</h2></div>
        <button disabled={busy || !!draft || !!inspect} onClick={() => setDraft({ kind: 'name', value: board.name })}>Rename</button></>}
      <span className="mb-spacer" />
      {/* On the canvas, what the selection offers takes the title row's place, over nothing of the board. */}
      {tile && contextual ? <div className="mb-context">{footer}</div> : <>
      {notice && <span className="mb-notice" role="status">{notice}</span>}
      {inspect ? inspected?.asset && !inspected.crop && mediaKind(inspected.asset) === 'image' &&
        <button aria-pressed={cutting} disabled={busy || !!draft} onClick={() => setCutting(v => !v)}
          title="Drag over the image to cut out a part; it goes in a frame beside the image">{cutting ? 'Stop cutting' : 'Cut a part'}</button>
      : tools}
      {tile && tool('Hide from board', ICONS.hide, tile.onHide, busy, 'Hide from the board (it stays in Files → Boards)')}</>}
      {tile && tool('Expand', ICONS.expand, () => tile.onExpand(), false, 'Open the full editor')}
      {!tile && <button disabled={busy} aria-label={inspect ? 'Back to board' : 'Close board'} onClick={inspect ? () => { setInspect(null); setCutting(false); } : onClose}>{inspect ? 'Back to board' : 'Close'}</button>}
    </header>
    {error && <p className="mb-error" role="alert">{error}</p>}
    {inspect?.asset ? <div className="mb-inspect">
      <ZoomImage src={mediaUrl(root, board.id, inspect.asset)} media={{ name: inspect.text, width: inspect.media?.w, height: inspect.media?.h }}
        marks={cuts.map((c, i) => <RegionMark key={c.id} region={c.crop!} n={i + 1} />)} marking={cutting && !draft}
        onRegion={r => setDraft({ kind: 'part', value: '', region: r })} onFail={() => setError('This image could not be opened.')} />
    </div> : <div className="mb-viewport" ref={viewport} tabIndex={-1} onPointerDown={e => pan(e)} onPointerLeave={() => hover(null)} data-no-pan={tile && !overflows ? undefined : ''}
      onClick={e => { if (!e.shiftKey && !(e.target as HTMLElement).closest('[data-mind-node]') && !busy) { select(null); setMode(null); } }}>
      {nodes.length === 0 && <div className="mb-empty">{tile ? 'Add a frame or text, or paste a screenshot here.' : 'Add a frame, text or media, or paste a screenshot.'}</div>}
      <div style={{ width: extent.w * zoom, height: extent.h * zoom, position: 'relative' }}>
        <div className="mb-plane" ref={plane} style={{ width: extent.w, height: extent.h, transform: `scale(${zoom})` }}>
          <svg width={extent.w} height={extent.h} aria-hidden="true" className="mb-links">
            {board.connections.map(edge => {
              const a = byId.get(edge.from), b = byId.get(edge.to);
              if (!a || !b) return null;
              const pa = at(a), pb = at(b), sa = size(a), sb = size(b);
              return <line key={edgeKey(edge)} x1={pa.x + sa.w / 2} y1={pa.y + sa.h / 2} x2={pb.x + sb.w / 2} y2={pb.y + sb.h / 2} />;
            })}
          </svg>
          {top.filter(isFrame).map(frameView)}
          {top.filter(n => !isFrame(n)).map(n => n.kind ? <Layer key={n.id} n={n} ctx={layerCtx} /> : isDesign(n) ? part(n) : note(n))}
          {pins()}
          {marquee && <div className="mb-marquee" aria-hidden="true" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        </div>
      </div>
    </div>}
    {!tile && <footer className="mb-foot" data-no-pan="">{footer}</footer>}
    {tile && <>
      {nodes.length > 0 && !inspect && <div className="mb-tile-zoom">{zoomControls}</div>}
      <span className="mb-tile-edge is-x" data-no-pan="" aria-hidden="true" title="Drag to resize" onPointerDown={e => resizeTile(e, 'x')} />
      <span className="mb-tile-edge is-y" data-no-pan="" aria-hidden="true" title="Drag to resize" onPointerDown={e => resizeTile(e, 'y')} />
      <span className="mb-tile-resize" data-no-pan="" aria-hidden="true" title="Drag to resize" onPointerDown={e => resizeTile(e, 'xy')} />
    </>}
  </>;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!tile) e.stopPropagation();
    if (!tile && e.code === 'Space' && !isTyping(e.target)) { e.preventDefault(); return; }
    if (e.key === 'Escape') { if (back()) { e.preventDefault(); e.stopPropagation(); } return; }
    // Delete asks before it removes, as the Delete button does; the canvas never sees the key.
    if ((e.key === 'Backspace' || e.key === 'Delete') && selectedNode && !isTyping(e.target) && !draft && !busy) {
      e.preventDefault(); e.stopPropagation(); setMode('delete'); return;
    }
    if (!isTyping(e.target) && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && board.undo) {
      e.preventDefault(); e.stopPropagation(); undo();
    }
  };
  if (tile) return <section ref={shell as RefObject<HTMLElement>} className={'mb-tile' + (contextual ? ' is-editing' : '')} aria-label={`Mind board ${board.name}`}
    data-mind-board={board.id} style={{ width: box!.width, height: box!.height }} onKeyDown={onKeyDown}>{content}</section>;
  return <dialog ref={shell as RefObject<HTMLDialogElement>} className="mb-editor" aria-label={board.name}
    onCancel={e => { e.preventDefault(); back(); }} onKeyDown={onKeyDown} onPointerDown={e => e.stopPropagation()}>{content}</dialog>;
}
