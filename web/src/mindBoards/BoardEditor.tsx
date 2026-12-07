import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { mediaKind } from '../../../shared/chatMedia.ts';
import { edgeKey, mediaUrl, PRESETS, type BoardView, type IncomingMedia, type MindNode, type MindPatch, type Placement, type Preset } from '../../../shared/mindBoards.ts';
import type { Region } from '../../../shared/artifacts.ts';
import { absolute, aspect, besideFrame, isDesign, isFrame, LABEL, partsFrameId, PRESET_TOKENS, sizeOf } from '../../../shared/designBoard.ts';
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

export function BoardEditor({ initial, root, onClose }: { initial: BoardView; root: string; onClose(): void }) {
  const [board, setBoard] = useState(initial);
  const [selected, select] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [zoom, setZoom] = useState(1);
  const [live, setLive] = useState<Live | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [inspect, setInspect] = useState<MindNode | null>(null);
  const [cutting, setCutting] = useState(false);
  const [natural, setNatural] = useState<Record<string, { w: number; h: number }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const nodes = board.nodes.map(n => n.id === live?.id ? { ...n, ...live } : n);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const selectedNode = selected ? byId.get(selected) : undefined;
  const size = (n: MindNode) => sizeOf(n, n.asset ? natural[n.asset] : undefined);
  const at = (n: MindNode) => absolute(n, byId);
  const top = nodes.filter(n => !n.parent || !byId.has(n.parent));
  const childrenOf = (frame: string) => nodes.filter(n => n.parent === frame);
  const extent = {
    w: Math.max(360, ...top.map(n => n.x + size(n).w + 36)),
    h: Math.max(256, ...top.map(n => n.y + size(n).h + 36)),
  };
  function fit() {
    const el = viewport.current;
    if (!el || el.clientWidth < 4 || el.clientHeight < 4) return;
    setZoom(Math.min(1, (el.clientWidth - 4) / extent.w, (el.clientHeight - 4) / extent.h));
    el.scrollTo(0, 0);
  }
  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    fit();
  }, []);
  // An agent's edits to this board show as they are saved; the owner's own come back from the save.
  useEffect(() => window.canvas?.onMindBoard?.(change => {
    if (change.id !== board.id || change.by !== 'agent') return;
    void window.canvas!.readMindBoard(root, board.id).then(next => {
      setBoard(next);
      if (next.undo) setNotice(`Agent: ${next.undo.summary}`);
      if (selected && !next.nodes.some(n => n.id === selected)) { select(null); setMode(null); }
    }, () => {});
  }), [board.id, root, selected]);

  function reveal(id: string) {
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`[data-mind-node="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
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

  /** The board point under a screen point. */
  function boardPoint(clientX: number, clientY: number) {
    const r = plane.current!.getBoundingClientRect();
    return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
  }
  /** The frame a point is in, other than `except`. */
  function frameAt(p: { x: number; y: number }, except?: string) {
    return [...top].reverse().find(f => isFrame(f) && f.id !== except && p.x >= f.x && p.y >= f.y && p.x <= f.x + size(f).w && p.y <= f.y + size(f).h);
  }
  /** Where new things go: inside the selected frame, else the middle of what is in view. */
  function placeInView(): Placement {
    const frame = selectedNode && (isFrame(selectedNode) ? selectedNode : selectedNode.parent ? byId.get(selectedNode.parent) : undefined);
    if (frame) return { parent: frame.id, x: 32, y: 32 + LABEL };
    const r = viewport.current!.getBoundingClientRect();
    const p = boardPoint(r.left + r.width / 2 - 120 * zoom, r.top + r.height / 2 - 80 * zoom);
    return { x: bounded(p.x), y: bounded(p.y) };
  }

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
    const position = (dx: number, dy: number) => ({ id: n.id, x: bounded(n.x + dx / zoom), y: bounded(n.y + dy / zoom) });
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
    const start = size(n), ratio = n.asset ? aspect(n, natural[n.asset]) : null;
    const next = (dx: number, dy: number) => {
      const w = Math.max(24, Math.round(start.w + dx / zoom));
      return { id: n.id, w, h: ratio ? Math.max(8, Math.round(w / ratio)) : Math.max(16, Math.round(start.h + dy / zoom)) };
    };
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true, onMove: (dx, dy) => setLive(next(dx, dy)),
      onDrop: (dx, dy) => { const s = next(dx, dy); setLive(s); void save({ nodes: [{ id: n.id, w: s.w, h: ratio ? null : s.h }] }, n.id); },
      onCancel: () => setLive(null),
    });
  }
  function keys(n: MindNode, e: KeyboardEvent<HTMLElement>) {
    if (!ARROWS.includes(e.key) || mode === 'link' || busy) return;
    e.preventDefault();
    const step = e.shiftKey ? 32 : 8;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (e.altKey && isDesign(n)) {
      const s = size(n), ratio = n.asset ? aspect(n, natural[n.asset]) : null;
      void save({ nodes: [{ id: n.id, w: Math.max(24, s.w + dx), h: ratio ? null : Math.max(16, s.h + dy) }] }, n.id);
    } else void save({ nodes: [{ id: n.id, x: bounded(n.x + dx), y: bounded(n.y + dy) }] }, n.id);
  }
  function pan(e: PointerEvent<HTMLElement>) {
    if (e.button || (e.target as HTMLElement).closest('[data-mind-node]')) return;
    const el = viewport.current!;
    const x = el.scrollLeft, y = el.scrollTop;
    trackDrag(e.nativeEvent, e.currentTarget, { frameMoves: true, onMove: (dx, dy) => el.scrollTo(x - dx, y - dy), onDrop: () => {} });
  }
  function back() {
    if (busy) return;
    if (draft) setDraft(null);
    else if (cutting) setCutting(false);
    else if (inspect) setInspect(null);
    else if (mode) setMode(null);
    else if (selected) select(null);
    else onClose();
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
  function onPaste(e: ClipboardEvent<HTMLDialogElement>) {
    if (draft || inspect || busy) return;
    const files = [...e.clipboardData.files];
    if (!files.length) return;
    e.preventDefault();
    void bring(files, placeInView());
  }
  function onDrop(e: DragEvent<HTMLDivElement>) {
    const files = [...e.dataTransfer.files];
    if (!files.length || busy || draft) return;
    e.preventDefault();
    const p = boardPoint(e.clientX, e.clientY);
    const frame = frameAt(p);
    void bring(files, frame ? { parent: frame.id, x: bounded(p.x - frame.x), y: bounded(p.y - frame.y) } : { x: bounded(p.x), y: bounded(p.y) });
  }
  function learn(n: MindNode, img: HTMLImageElement) {
    if (n.media || !n.asset || natural[n.asset] || !img.naturalWidth) return;
    setNatural(v => ({ ...v, [n.asset!]: { w: img.naturalWidth, h: img.naturalHeight } }));
  }
  const editText = (n: MindNode) => { if (mode !== 'link' && !busy) { select(n.id); setDraft({ kind: 'text', value: n.text }); } };

  /** An original mind-board card: a header to drag, its media and its words. */
  function note(n: MindNode) {
    const url = n.asset && mediaUrl(root, board.id, n.asset);
    const video = n.asset && mediaKind(n.asset) === 'video';
    const s = size(n);
    const linked = selected && board.connections.some(e => edgeKey(e) === edgeKey({ from: selected, to: n.id }));
    return <article key={n.id} data-mind-node={n.id} className={'mb-node' + (selected === n.id ? ' is-selected' : '')}
      style={{ left: n.x, top: n.y, width: s.w, height: s.h }}>
      <button className="mb-handle" disabled={busy || !!draft} aria-pressed={selected === n.id} aria-label={'Select ' + (n.text || n.id)}
        title="Drag or use the arrow keys to move · Select for actions" onPointerDown={e => move(n, e)} onClick={() => choose(n)} onKeyDown={e => keys(n, e)}>
        <span aria-hidden="true">⠿</span>{url ? video ? 'Video' : 'Image' : 'Text'}
        {mode === 'link' && selected !== n.id && <b>{linked ? 'Disconnect' : 'Connect'}</b>}
      </button>
      {url && (video ? <video controls preload="metadata" aria-label={n.text} src={url} onFocus={() => { if (mode !== 'link' && !draft) select(n.id); }} onError={() => setError('This video format could not be played.')} />
        : <button className="mb-image" aria-label={'Open image ' + n.text} onClick={() => { if (mode === 'link') choose(n); else { select(n.id); setInspect(n); } }}>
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
    return <div key={n.id} data-mind-node={n.id} className={`mb-part is-${kind}` + (selected === n.id ? ' is-selected' : '')}
      style={{ left: n.x, top: n.y, width: s.w, height: s.h, ...styleVars(n.style) }}>
      <button className="mb-part-label" disabled={busy || !!draft} aria-pressed={selected === n.id}
        aria-label={`${labelOf(n)}, ${n.crop ? 'image region' : kind}${frame ? ' in ' + labelOf(frame) : ''}`}
        title={n.ui?.ref ? `From ${n.ui.ref}` : n.crop ? 'A region of an image: pixels, not layers' : 'Drag to move · arrow keys move, Alt+arrows resize'}
        onPointerDown={e => move(n, e)} onClick={() => choose(n)} onKeyDown={e => keys(n, e)} onDoubleClick={() => editText(n)}>
        {labelOf(n)}{n.crop && <small> · region</small>}{mode === 'link' && selected !== n.id && <b>{linked ? ' · Disconnect' : ' · Connect'}</b>}
      </button>
      <div className="mb-part-body" onPointerDown={e => move(n, e)} onClick={() => choose(n)}
        onDoubleClick={() => { if (url && !video && mode !== 'link') setInspect(n); }}>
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
    return <section key={f.id} data-mind-node={f.id} className={'mb-frame' + (selected === f.id ? ' is-selected' : '') + (target === f.id ? ' is-target' : '')}
      style={{ left: f.x, top: f.y, width: s.w, height: s.h, ...styleVars(f.style) }} aria-label={'Frame ' + labelOf(f)}>
      <button className="mb-frame-label" disabled={busy || !!draft} aria-pressed={selected === f.id} aria-label={`Frame ${labelOf(f)}, ${kids.length} parts`}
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
  return <dialog ref={dialog} className="mb-editor" aria-label={board.name} onCancel={e => { e.preventDefault(); back(); }} onPaste={onPaste}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); back(); return; }
      const typing = (e.target as HTMLElement).closest('textarea, input');
      if (!typing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    }}
    onPointerDown={e => e.stopPropagation()}>
    <header className="mb-head">
      <div><small>Mind board</small><h2 title={board.name}>{board.name}</h2></div>
      <button disabled={busy || !!draft || !!inspect} onClick={() => setDraft({ kind: 'name', value: board.name })}>Rename</button>
      <span className="mb-spacer" />
      {notice && <span className="mb-notice" role="status">{notice}</span>}
      {inspect ? inspected?.asset && !inspected.crop && mediaKind(inspected.asset) === 'image' &&
        <button aria-pressed={cutting} disabled={busy || !!draft} onClick={() => setCutting(v => !v)}
          title="Drag over the image to cut out a part; it goes in a frame beside the image">{cutting ? 'Stop cutting' : 'Cut a part'}</button>
      : <>
        <button disabled={busy || !!draft} onClick={() => { setDraft({ kind: 'frame', value: '' }); setMode(null); }}>＋ Frame</button>
        <button disabled={busy || !!draft} onClick={() => { setDraft({ kind: 'new', value: '' }); setMode(null); }}>＋ Text</button>
        <button disabled={busy || !!draft} onClick={() => void run(() => window.canvas!.pickMindBoardMedia(root, board.id, placeInView()))}>Add media…</button>
        <button disabled={busy || !!draft || !board.undo} title={board.undo ? `Undo: ${board.undo.summary}${board.undo.by === 'agent' ? ' (agent)' : ''} · ⌘Z` : 'Nothing to undo'}
          aria-label={board.undo ? `Undo ${board.undo.summary}` : 'Undo'} onClick={undo}>Undo</button>
      </>}
      <button disabled={busy} aria-label={inspect ? 'Back to board' : 'Close board'} onClick={inspect ? () => { setInspect(null); setCutting(false); } : onClose}>{inspect ? 'Back to board' : 'Close'}</button>
    </header>
    {error && <p className="mb-error" role="alert">{error}</p>}
    {inspect?.asset ? <div className="mb-inspect">
      <ZoomImage src={mediaUrl(root, board.id, inspect.asset)} media={{ name: inspect.text, width: inspect.media?.w, height: inspect.media?.h }}
        marks={cuts.map((c, i) => <RegionMark key={c.id} region={c.crop!} n={i + 1} />)} marking={cutting && !draft}
        onRegion={r => setDraft({ kind: 'part', value: '', region: r })} onFail={() => setError('This image could not be opened.')} />
    </div> : <div className="mb-viewport" ref={viewport} onPointerDown={pan}
      onClick={e => { if (!(e.target as HTMLElement).closest('[data-mind-node]') && !busy) { select(null); setMode(null); } }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={onDrop}>
      {nodes.length === 0 && <div className="mb-empty">Add a frame, text or media, or paste a screenshot.</div>}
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
    <footer className="mb-foot">
      {draft ? <form className="mb-draft" onSubmit={e => { e.preventDefault(); finishDraft(); }}>
        <label>{DRAFT_LABEL[draft.kind]}
          <textarea key={draft.kind} autoFocus rows={draft.kind === 'new' || draft.kind === 'text' ? 3 : 1} value={draft.value} maxLength={draft.kind === 'name' ? 100 : 4000}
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
        <span className="mb-spacer" />
        <div className="mb-zoom"><button aria-label="Zoom out" onClick={() => setZoom(v => Math.max(.05, v / 1.25))}>−</button>
          <button title="Actual size" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button aria-label="Zoom in" onClick={() => setZoom(v => Math.min(2, v * 1.25))}>＋</button>
          <button onClick={fit}>Fit</button></div>
      </>}
    </footer>
  </dialog>;
}
