// A mind board's editor. On the canvas it is a tile in its project's zone (`tile`): it moves and
// zooms with the board, and frames, parts and notes are edited where they are. Expanded, it is a
// dialog with its own zoom, the full-size image view and cutting parts from a screenshot.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { mediaKind } from '../../../shared/chatMedia.ts';
import { edgeKey, mediaUrl, PRESETS, TILE_HEAD, TILE_MIN_H, TILE_MIN_W, type BoardView, type IncomingMedia, type MindNode, type MindPatch, type Placement, type Preset } from '../../../shared/mindBoards.ts';
import type { Region } from '../../../shared/artifacts.ts';
import { absolute, aspect, besideFrame, extentOf, isDesign, isFrame, LABEL, partsFrameId, PRESET_TOKENS, sizeOf } from '../../../shared/designBoard.ts';
import { trackDrag } from '../canvas/drag.ts';
import { RegionMark, ZoomImage } from '../artifacts/ZoomImage.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { ComponentView, CropView, styleVars } from './DesignParts.tsx';

const bounded = (value: number) => Math.max(0, Math.min(100_000, Math.round(value)));
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
type Draft = { kind: 'name' | 'text' | 'new' | 'frame' | 'part'; value: string; region?: Region };
type Mode = 'link' | 'delete' | 'style' | null;
/** A node being moved (its x/y in its frame) or resized, before the save. */
type Live = { id: string; x?: number; y?: number; w?: number; h?: number };
const labelOf = (n: MindNode) => (n.text || n.ui?.label || 'Untitled').split('\n')[0]!;
/** A short random id part; getRandomValues works outside secure contexts too. */
const short = () => [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
const MEDIA = /^(image|video)\//;
const DRAFT_LABEL = { name: 'Board name', frame: 'Frame name', part: 'Name this part', text: 'Text', new: 'Node text' };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('textarea, input');

/** The tile's place on the canvas: its size, and what it asks of the zone around it. */
export interface TileProps {
  width: number;
  height: number;
  /** Open the expanded editor, at an image's full-size view when one is named. */
  onExpand(inspect?: string): void;
  onHide(): void;
  /** The owner's width for the tile; its height follows the board. */
  onResize(width: number): void;
}

const icon = (d: ReactNode) => <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">{d}</svg>;
const ICONS = {
  frame: icon(<path d="M5 2.5v11M11 2.5v11M2.5 5h11M2.5 11h11" />),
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
  const [selected, select] = useState<string | null>(null);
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
  const shell = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const nodes = board.nodes.map(n => n.id === live?.id ? { ...n, ...live } : n);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const selectedNode = selected ? byId.get(selected) : undefined;
  const size = (n: MindNode) => sizeOf(n, n.asset ? natural[n.asset] : undefined);
  const at = (n: MindNode) => absolute(n, byId);
  const top = nodes.filter(n => !n.parent || !byId.has(n.parent));
  const childrenOf = (frame: string) => nodes.filter(n => n.parent === frame);
  const extent = extentOf(nodes, size);
  const box = tileSize ?? (tile && { width: tile.width, height: tile.height });
  function fit() {
    const el = viewport.current;
    if (!el || el.clientWidth < 4 || el.clientHeight < 4) return;
    setZoom(Math.min(1, (el.clientWidth - 4) / extent.w, (el.clientHeight - 4) / extent.h));
    if (!tile) el.scrollTo(0, 0);
  }
  useLayoutEffect(() => {
    if (!tile && !(shell.current as HTMLDialogElement | null)?.open) (shell.current as HTMLDialogElement | null)?.showModal();
    fit();
  }, []);
  // On the canvas the whole board always fits its tile; the canvas's own zoom does the rest.
  useLayoutEffect(() => { if (tile) fit(); }, [tile && box?.width, tile && box?.height, extent.w, extent.h]);
  // Any saved change to this board shows here: an agent's, or the owner's in the other view of it.
  useEffect(() => window.canvas?.onMindBoard?.(change => {
    if (change.id !== board.id) return;
    void window.canvas!.readMindBoard(root, board.id).then(next => {
      setBoard(next);
      if (change.by === 'agent' && next.undo) setNotice(`Agent: ${next.undo.summary}`);
      if (selected && !next.nodes.some(n => n.id === selected)) { select(null); setMode(null); }
    }, () => {});
  }), [board.id, root, selected]);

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
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); setLive(null); setTarget(null); }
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
  /** The frame a point is in, other than `except`. */
  function frameAt(p: { x: number; y: number }, except?: string) {
    return [...top].reverse().find(f => isFrame(f) && f.id !== except && p.x >= f.x && p.y >= f.y && p.x <= f.x + size(f).w && p.y <= f.y + size(f).h);
  }
  /** Where new things go: inside the selected frame, else the middle of what is in view. */
  function placeInView(): Placement {
    const frame = selectedNode && (isFrame(selectedNode) ? selectedNode : selectedNode.parent ? byId.get(selectedNode.parent) : undefined);
    if (frame) return { parent: frame.id, x: 32, y: 32 + LABEL };
    // On the canvas the board grows downward, under what is there.
    if (tile) return nodes.length ? { x: 32, y: bounded(extent.h - 12) } : { x: 32, y: 36 };
    const r = viewport.current!.getBoundingClientRect(), k = scale();
    const p = boardPoint(r.left + r.width / 2 - 120 * k, r.top + r.height / 2 - 80 * k);
    return { x: bounded(p.x), y: bounded(p.y) };
  }
  const openImage = (n: MindNode) => { select(n.id); if (tile) tile.onExpand(n.id); else setInspect(n); };

  function choose(n: MindNode) {
    if (busy || draft) return;
    if (mode === 'link' && selected && selected !== n.id) {
      const e = { from: selected, to: n.id };
      const connected = board.connections.some(link => edgeKey(link) === edgeKey(e));
      void save(connected ? { disconnect: [e] } : { connect: [e] });
    } else { select(n.id); if (mode !== 'link' || selected === n.id) setMode(null); }
  }
  function move(n: MindNode, e: PointerEvent<HTMLElement>) {
    if (e.button || busy || draft || mode === 'link') return;
    e.stopPropagation();
    select(n.id); if (mode) setMode(null);
    // Keys (arrows, ⌘Z, Escape) then go to the board, as after a click on a card. Cancelling the
    // press stops the browser moving focus back to the page on the mousedown that follows.
    e.preventDefault();
    (e.currentTarget.closest('[data-mind-node]')?.querySelector<HTMLElement>(':scope > button') ?? null)?.focus({ preventScroll: true });
    const k = scale();
    const position = (dx: number, dy: number) => ({ id: n.id, x: bounded(n.x + dx / k), y: bounded(n.y + dy / k) });
    const centre = (p: { x: number; y: number }) => {
      const base = n.parent ? byId.get(n.parent) : undefined;
      const s = size(n);
      return { x: (base?.x ?? 0) + p.x + s.w / 2, y: (base?.y ?? 0) + p.y + s.h / 2 };
    };
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true,
      onMove: (dx, dy) => {
        const p = position(dx, dy);
        setLive(p);
        if (!isFrame(n) && isDesign(n)) setTarget(frameAt(centre(p), n.id)?.id ?? null);
      },
      onDrop: (dx, dy) => {
        const p = position(dx, dy);
        setLive(p);
        if (isFrame(n) || !isDesign(n)) { void save({ nodes: [p] }, n.id); return; }
        // A part let go over another frame, or outside every frame, moves there.
        const c = centre(p), s = size(n);
        const frame = frameAt(c, n.id);
        const into = frame?.id ?? null;
        if (into === (n.parent ?? null)) { void save({ nodes: [p] }, n.id); return; }
        const x = bounded(c.x - s.w / 2 - (frame?.x ?? 0)), y = bounded(c.y - s.h / 2 - (frame?.y ?? 0));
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
  /** The tile's right edge: its width on the canvas, in canvas pixels. The board scales with it,
      so the height follows. */
  function resizeTile(e: PointerEvent<HTMLElement>) {
    if (e.button || !tile) return;
    e.stopPropagation();
    const el = shell.current!;
    const k = el.getBoundingClientRect().width / el.offsetWidth || 1;
    const next = (dx: number) => {
      const width = Math.max(TILE_MIN_W, Math.round(tile.width + dx / k));
      return { width, height: Math.max(TILE_MIN_H, Math.round(TILE_HEAD + 2 + extent.h * Math.min(1, (width - 2) / extent.w))) };
    };
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true, onMove: dx => setTileSize(next(dx)),
      onDrop: dx => { const s = next(dx); setTileSize(s); tile.onResize(s.width); },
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
    if (e.altKey && isDesign(n)) {
      const s = size(n), ratio = n.asset ? aspect(n, natural[n.asset]) : null;
      void save({ nodes: [{ id: n.id, w: Math.max(24, s.w + dx), h: ratio ? null : Math.max(16, s.h + dy) }] }, n.id);
    } else void save({ nodes: [{ id: n.id, x: bounded(n.x + dx), y: bounded(n.y + dy) }] }, n.id);
  }
  function pan(e: PointerEvent<HTMLElement>) {
    // On the canvas, a press on the tile's empty space pans the canvas instead.
    if (tile || e.button || (e.target as HTMLElement).closest('[data-mind-node]')) return;
    const el = viewport.current!;
    const x = el.scrollLeft, y = el.scrollTop;
    trackDrag(e.nativeEvent, e.currentTarget, { frameMoves: true, onMove: (dx, dy) => el.scrollTo(x - dx, y - dy), onDrop: () => {} });
  }
  /** Escape steps back one level; false when there is nothing left to step back from on the canvas. */
  function back(): boolean {
    if (busy) return true;
    if (draft) setDraft(null);
    else if (cutting) setCutting(false);
    else if (inspect) setInspect(null);
    else if (mode) setMode(null);
    else if (selected) select(null);
    else if (onClose) onClose();
    else return false;
    return true;
  }
  function finishDraft() {
    if (busy || !draft?.value.trim()) return;
    const value = draft.value.trim();
    if (draft.kind === 'name') void save({ name: value });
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
    return <article key={n.id} data-mind-node={n.id} data-no-pan="" className={'mb-node' + (selected === n.id ? ' is-selected' : '')}
      style={{ left: n.x, top: n.y, width: s.w, height: s.h }}>
      <button className="mb-handle" disabled={!!draft} aria-pressed={selected === n.id} aria-label={'Select ' + (n.text || n.id)}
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
    return <div key={n.id} data-mind-node={n.id} data-no-pan="" className={`mb-part is-${kind}` + (selected === n.id ? ' is-selected' : '')}
      style={{ left: n.x, top: n.y, width: s.w, height: s.h, ...styleVars(n.style) }}>
      <button className="mb-part-label" disabled={!!draft} aria-pressed={selected === n.id}
        aria-label={`${labelOf(n)}, ${n.crop ? 'image region' : kind}${frame ? ' in ' + labelOf(frame) : ''}`}
        title={n.ui?.ref ? `From ${n.ui.ref}` : n.crop ? 'A region of an image: pixels, not layers' : 'Drag to move · arrow keys move, Alt+arrows resize'}
        onPointerDown={e => move(n, e)} onClick={() => choose(n)} onKeyDown={e => keys(n, e)} onDoubleClick={() => editText(n)}>
        {labelOf(n)}{n.crop && <small> · region</small>}{mode === 'link' && selected !== n.id && <b>{linked ? ' · Disconnect' : ' · Connect'}</b>}
      </button>
      <div className="mb-part-body" onPointerDown={e => move(n, e)} onClick={() => choose(n)}
        onDoubleClick={() => { if (url && !video && mode !== 'link') openImage(n); }}>
        {n.ui ? <ComponentView ui={n.ui} />
          : n.crop && url ? <CropView src={url} crop={n.crop} alt={labelOf(n)} />
          : url ? video ? <video controls preload="metadata" aria-label={n.text} src={url} />
            : <img src={url} alt={labelOf(n)} loading="lazy" draggable={false} onLoad={e => learn(n, e.currentTarget)} />
          : <span className="dc dc-text">{n.text}</span>}
      </div>
      {selected === n.id && !busy && <span className="mb-resize" aria-hidden="true" title="Resize" onPointerDown={e => resize(n, e)} />}
    </div>;
  }
  function frameView(f: MindNode) {
    const s = size(f);
    const kids = childrenOf(f.id);
    const source = f.from ? byId.get(f.from) : undefined;
    const about = [f.style?.name && `${f.style.name} style`, f.from && `variant of ${source ? labelOf(source) : f.from}`].filter(Boolean).join(' · ');
    return <section key={f.id} data-mind-node={f.id} data-no-pan="" className={'mb-frame' + (selected === f.id ? ' is-selected' : '') + (target === f.id ? ' is-target' : '')}
      style={{ left: f.x, top: f.y, width: s.w, height: s.h, ...styleVars(f.style) }} aria-label={'Frame ' + labelOf(f)}>
      <button className="mb-frame-label" disabled={!!draft} aria-pressed={selected === f.id} aria-label={`Frame ${labelOf(f)}, ${kids.length} parts`}
        onPointerDown={e => move(f, e)} onClick={() => choose(f)} onKeyDown={e => keys(f, e)} onDoubleClick={() => editText(f)}>
        {labelOf(f)}{about && <small>{about}</small>}
      </button>
      <div className="mb-frame-body" onPointerDown={e => { if (e.target === e.currentTarget) move(f, e); }} onClick={e => { if (e.target === e.currentTarget) choose(f); }}>
        {kids.length === 0 && <span className="mb-frame-empty">Drop components or screenshots here</span>}
        {kids.map(c => part(c, f))}
      </div>
      {selected === f.id && !busy && <span className="mb-resize" aria-hidden="true" title="Resize" onPointerDown={e => resize(f, e)} />}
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
    {tool('Add media…', ICONS.media, () => void run(() => window.canvas!.pickMindBoardMedia(root, board.id, placeInView())), busy || !!draft, 'Add images or videos (or paste, or drop them here)')}
    {tool('Undo', ICONS.undo, undo, busy || !!draft || !board.undo, undoTitle, board.undo ? `Undo ${board.undo.summary}` : 'Undo')}
  </>;
  const contextual = draft || mode || selectedNode;
  const footer = draft ? <form className="mb-draft" data-no-pan="" onSubmit={e => { e.preventDefault(); finishDraft(); }}>
    <label>{DRAFT_LABEL[draft.kind]}
      <textarea key={draft.kind} autoFocus rows={!tile && (draft.kind === 'new' || draft.kind === 'text') ? 3 : 1} value={draft.value} maxLength={draft.kind === 'name' ? 100 : 4000}
        onChange={e => setDraft({ ...draft, value: e.target.value })} onKeyDown={e => { if (e.key === 'Enter' && (!['new', 'text'].includes(draft.kind) || e.metaKey || e.ctrlKey)) { e.preventDefault(); finishDraft(); } }} />
    </label><button disabled={busy || !draft.value.trim()}>Save</button><button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
  </form> : inspect ? <span>{cutting ? 'Drag over the image to cut out a part. A part is a region of pixels with your name for it.' : `${cuts.length} ${cuts.length === 1 ? 'part' : 'parts'} cut from this image`}</span> : <>
    {mode === 'link' ? <><span>Select another node to connect or disconnect.</span><button disabled={busy} onClick={() => setMode(null)}>Cancel</button></>
    : mode === 'delete' && selectedNode ? <><span>{isFrame(selectedNode) ? `Remove “${labelOf(selectedNode)}” and its ${childrenOf(selectedNode.id).length} parts?` : `Remove “${labelOf(selectedNode)}” and its connections?`}</span>
      <button disabled={busy} onClick={() => void save({ removeNodes: [selectedNode.id] })}>Remove</button><button onClick={() => setMode(null)}>Cancel</button></>
    : mode === 'style' && frameSelected ? <><span>New style beside “{labelOf(frameSelected)}”:</span>
      {PRESETS.map(p => <button key={p} className="mb-swatch" disabled={busy} onClick={() => variant(frameSelected, p)}
        style={{ ['--sw-a' as string]: PRESET_TOKENS[p].canvas, ['--sw-b' as string]: PRESET_TOKENS[p].accent }}><i aria-hidden="true" />{PRESET_TOKENS[p].name}</button>)}
      <button disabled={busy} onClick={() => setMode(null)}>Cancel</button></>
    : selectedNode ? <><button disabled={busy} onClick={() => setDraft({ kind: 'text', value: selectedNode.text })}>{frameSelected ? 'Rename frame' : 'Edit text'}</button>
      {frameSelected && <><button disabled={busy || childrenOf(frameSelected.id).length === 0} onClick={() => void save({ arrange: [{ frame: frameSelected.id }] }, frameSelected.id)}>Arrange</button>
        <button disabled={busy || childrenOf(frameSelected.id).length === 0} onClick={() => setMode('style')}>New style…</button></>}
      {!frameSelected && <button disabled={busy || nodes.length < 2} onClick={() => setMode('link')}>Connections</button>}
      <button disabled={busy} onClick={() => setMode('delete')}>Delete</button></>
    : <span>{nodes.length} {nodes.length === 1 ? 'node' : 'nodes'} · {board.connections.length} {board.connections.length === 1 ? 'connection' : 'connections'}</span>}
    {!tile && <><span className="mb-spacer" />
      <div className="mb-zoom"><button aria-label="Zoom out" onClick={() => setZoom(v => Math.max(.05, v / 1.25))}>−</button>
        <button title="Actual size" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button aria-label="Zoom in" onClick={() => setZoom(v => Math.min(2, v * 1.25))}>＋</button>
        <button onClick={fit}>Fit</button></div></>}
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
    </div> : <div className="mb-viewport" ref={viewport} onPointerDown={pan}
      onClick={e => { if (!(e.target as HTMLElement).closest('[data-mind-node]') && !busy) { select(null); setMode(null); } }}>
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
          {top.filter(n => !isFrame(n)).map(n => isDesign(n) ? part(n) : note(n))}
        </div>
      </div>
    </div>}
    {!tile && <footer className="mb-foot" data-no-pan="">{footer}</footer>}
    {tile && <span className="mb-tile-resize" data-no-pan="" aria-hidden="true" title="Drag to widen or narrow the board" onPointerDown={resizeTile} />}
  </>;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!tile) e.stopPropagation();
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
