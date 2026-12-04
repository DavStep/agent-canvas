import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { mediaKind } from '../../../shared/chatMedia.ts';
import { edgeKey, mediaUrl, type MindBoard, type MindNode, type MindPatch } from '../../../shared/mindBoards.ts';
import { trackDrag } from '../canvas/drag.ts';
import { ZoomImage } from '../artifacts/ZoomImage.tsx';
import { errorText } from '../preview/BrowserTab.tsx';

const width = 244;
const nodeHeight = (n: MindNode) => n.asset ? 206 : 132;
const bounded = (value: number) => Math.max(0, Math.min(100_000, Math.round(value)));
type Draft = { kind: 'name' | 'text' | 'new'; value: string };

export function BoardEditor({ initial, root, onClose }: { initial: MindBoard; root: string; onClose(): void }) {
  const [board, setBoard] = useState(initial);
  const [selected, select] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [inspect, setInspect] = useState<MindNode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const selectedNode = board.nodes.find(n => n.id === selected);
  const nodes = board.nodes.map(n => n.id === drag?.id ? { ...n, ...drag } : n);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const extent = {
    w: Math.max(360, ...nodes.map(n => n.x + width + 36)),
    h: Math.max(256, ...nodes.map(n => n.y + nodeHeight(n) + 36)),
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
  async function save(patch: Omit<MindPatch, 'id'> | 'pick', nextId?: string) {
    setBusy(true); setError('');
    try {
      const updated = patch === 'pick' ? await window.canvas!.pickMindBoardMedia(root, board.id)
        : await window.canvas!.updateMindBoard(root, { id: board.id, ...patch });
      setBoard(updated); setDraft(null); setDeleting(false); setLinking(false);
      const focus = nextId ?? (patch === 'pick' ? updated.nodes.find(n => !byId.has(n.id))?.id : undefined);
      if (focus) {
        select(focus);
        requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`[data-mind-node="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      }
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); setDrag(null); }
  }
  function choose(n: MindNode) {
    if (busy || draft) return;
    setDeleting(false);
    if (linking && selected && selected !== n.id) {
      const e = { from: selected, to: n.id };
      const connected = board.connections.some(link => edgeKey(link) === edgeKey(e));
      void save(connected ? { disconnect: [e] } : { connect: [e] });
    } else { select(n.id); setLinking(false); }
  }
  function move(n: MindNode, e: PointerEvent<HTMLButtonElement>) {
    if (e.button || busy || draft || linking) return;
    select(n.id); setDeleting(false);
    const position = (dx: number, dy: number) => ({ id: n.id, x: bounded(n.x + dx / zoom), y: bounded(n.y + dy / zoom) });
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true, onMove: (dx, dy) => setDrag(position(dx, dy)),
      onDrop: (dx, dy) => { const p = position(dx, dy); setDrag(p); void save({ nodes: [p] }); }, onCancel: () => setDrag(null),
    });
  }
  function pan(e: PointerEvent<HTMLElement>) {
    if (e.button || (e.target as HTMLElement).closest('[data-mind-node]')) return;
    const el = viewport.current!;
    const x = el.scrollLeft, y = el.scrollTop;
    trackDrag(e.nativeEvent, e.currentTarget, { frameMoves: true, onMove: (dx, dy) => el.scrollTo(x - dx, y - dy), onDrop: () => {} });
  }
  function back() {
    if (busy) return;
    if (inspect) setInspect(null);
    else if (draft || linking || deleting) { setDraft(null); setLinking(false); setDeleting(false); }
    else onClose();
  }
  function finishDraft() {
    if (busy || !draft?.value.trim()) return;
    if (draft.kind === 'name') void save({ name: draft.value });
    else {
      const id = draft.kind === 'new' ? crypto.randomUUID() : selected!;
      void save({ nodes: [{ id, text: draft.value }] }, id);
    }
  }
  return <dialog ref={dialog} className="mb-editor" aria-label={board.name} onCancel={e => { e.preventDefault(); back(); }}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); back(); } }}
    onPointerDown={e => e.stopPropagation()}>
    <header className="mb-head">
      <div><small>Mind board</small><h2 title={board.name}>{board.name}</h2></div>
      <button disabled={busy || !!draft || !!inspect} onClick={() => setDraft({ kind: 'name', value: board.name })}>Rename</button>
      <span className="mb-spacer" />
      {!inspect && <><button disabled={busy || !!draft} onClick={() => { setDraft({ kind: 'new', value: '' }); setLinking(false); }}>＋ Text</button>
        <button disabled={busy || !!draft} onClick={() => void save('pick')}>Add media…</button></>}
      <button disabled={busy} aria-label={inspect ? 'Back to board' : 'Close board'} onClick={inspect ? () => setInspect(null) : onClose}>{inspect ? 'Back to board' : 'Close'}</button>
    </header>
    {error && <p className="mb-error" role="alert">{error}</p>}
    {inspect?.asset ? <div className="mb-inspect"><ZoomImage src={mediaUrl(root, board.id, inspect.asset)} media={{ name: inspect.text }}
      marks={null} marking={false} onRegion={() => {}} onFail={() => setError('This image could not be opened.')} /></div> : <>
    <div className="mb-viewport" ref={viewport} onPointerDown={pan}>
      {nodes.length === 0 && <div className="mb-empty">Add text or media to place your first node.</div>}
      <div style={{ width: extent.w * zoom, height: extent.h * zoom, position: 'relative' }}>
        <div className="mb-plane" style={{ width: extent.w, height: extent.h, transform: `scale(${zoom})` }}>
          <svg width={extent.w} height={extent.h} aria-hidden="true" className="mb-links">
            {board.connections.map(edge => {
              const a = byId.get(edge.from), b = byId.get(edge.to);
              return a && b && <line key={edgeKey(edge)} x1={a.x + width / 2} y1={a.y + nodeHeight(a) / 2}
                x2={b.x + width / 2} y2={b.y + nodeHeight(b) / 2} />;
            })}
          </svg>
          {nodes.map(n => {
            const url = n.asset && mediaUrl(root, board.id, n.asset);
            const video = n.asset && mediaKind(n.asset) === 'video';
            const linked = selected && board.connections.some(e => edgeKey(e) === edgeKey({ from: selected, to: n.id }));
            return <article key={n.id} data-mind-node={n.id} className={'mb-node' + (selected === n.id ? ' is-selected' : '')}
              style={{ left: n.x, top: n.y, width, height: nodeHeight(n) }}>
              <button className="mb-handle" disabled={busy || !!draft} aria-pressed={selected === n.id} aria-label={'Select ' + (n.text || n.id)}
                title="Drag or use the arrow keys to move · Select for actions" onPointerDown={e => move(n, e)} onClick={() => choose(n)}
                onKeyDown={e => {
                  if (linking || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                  e.preventDefault();
                  const step = e.shiftKey ? 32 : 8;
                  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                  const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
                  void save({ nodes: [{ id: n.id, x: bounded(n.x + dx), y: bounded(n.y + dy) }] }, n.id);
                }}>
                <span aria-hidden="true">⠿</span>{url ? video ? 'Video' : 'Image' : 'Text'}
                {linking && selected !== n.id && <b>{linked ? 'Disconnect' : 'Connect'}</b>}
              </button>
              {url && (video ? <video controls preload="metadata" aria-label={n.text} src={url} onFocus={() => { if (!linking && !draft) select(n.id); }} onError={() => setError('This video format could not be played.')} />
                : <button className="mb-image" aria-label={'Open image ' + n.text} onClick={() => { if (linking) choose(n); else { select(n.id); setInspect(n); } }}>
                  <img src={url} alt={n.text} loading="lazy" draggable={false} /></button>)}
              <button className={'mb-words' + (url ? ' is-caption' : '')} disabled={busy || !!draft} onClick={() => choose(n)}
                onDoubleClick={() => { if (!linking && !busy) { select(n.id); setDraft({ kind: 'text', value: n.text }); } }}>{n.text || 'Untitled'}</button>
            </article>;
          })}
        </div>
      </div>
    </div>
    <footer className="mb-foot">
      {draft ? <form className="mb-draft" onSubmit={e => { e.preventDefault(); finishDraft(); }}>
        <label>{draft.kind === 'name' ? 'Board name' : 'Node text'}
          <textarea key={draft.kind} autoFocus rows={draft.kind === 'name' ? 1 : 3} value={draft.value} maxLength={draft.kind === 'name' ? 100 : 4000}
            onChange={e => setDraft({ ...draft, value: e.target.value })} onKeyDown={e => { if (e.key === 'Enter' && (draft.kind === 'name' || e.metaKey || e.ctrlKey)) { e.preventDefault(); finishDraft(); } }} />
        </label><button disabled={busy || !draft.value.trim()}>Save</button><button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
      </form> : <>
        {linking ? <><span>Select another node to connect or disconnect.</span><button disabled={busy} onClick={() => setLinking(false)}>Cancel</button></>
        : deleting ? <><span>Remove this node and its connections?</span><button disabled={busy} onClick={() => void save({ removeNodes: [selected!] })}>Remove node</button><button onClick={() => setDeleting(false)}>Cancel</button></>
        : selectedNode ? <><button disabled={busy} onClick={() => setDraft({ kind: 'text', value: selectedNode.text })}>Edit text</button>
          <button disabled={busy || nodes.length < 2} onClick={() => setLinking(true)}>Connections</button>
          <button disabled={busy} onClick={() => setDeleting(true)}>Delete</button></>
        : <span>{nodes.length} {nodes.length === 1 ? 'node' : 'nodes'} · {board.connections.length} {board.connections.length === 1 ? 'connection' : 'connections'}</span>}
        <span className="mb-spacer" />
        <div className="mb-zoom"><button aria-label="Zoom out" onClick={() => setZoom(v => Math.max(.05, v / 1.25))}>−</button>
          <button title="Actual size" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button aria-label="Zoom in" onClick={() => setZoom(v => Math.min(2, v * 1.25))}>＋</button>
          <button onClick={fit}>Fit</button></div>
      </>}
    </footer></>}
  </dialog>;
}
