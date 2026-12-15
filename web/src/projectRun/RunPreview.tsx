import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { RunPreviewCommand, PreviewState } from '../../../shared/bridge.ts';
import { isItemPlace, zonePlace, type ItemPlace, type ZonePlace } from '../../../shared/boardItems.ts';
import type { ProjectResult, RunDevice } from '../../../shared/projectRun.ts';
import { itemLive } from '../board/itemLive.ts';
import { resizeAnchor } from '../board/geometry.ts';
import { moveBoardItem } from '../board/moveBoardItem.ts';
import { trackDrag } from '../canvas/drag.ts';
import { CardIcon } from '../components/CardIcon.tsx';
import { closeMenu, Dropdown, MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
import { RunGuest, watchRunVisibility } from './runGuest.ts';
import { loadFailure } from '../preview/loadFailure.ts';
import { frameGeometry, prefsKey, readFrame, resizeFrame, rotateFrame, writeFrame, type FramePrefs } from './deviceFrame.ts';
import { RunBoard } from './runBoard.tsx';

// The live page reaches the panel's one-pixel border on each side.
const panelBorderWidth = 2;
type Place = ItemPlace | 'left' | 'right' | null;
function ToolGlyph({ path }: { path: string }) {
  return <svg className="i" aria-hidden="true" width="15" height="15" viewBox="0 0 16 16"><path d={path}/></svg>;
}
const choices = [
  { id: 'auto', label: 'Automatic' }, { id: 'phone', label: 'Phone', detail: '390 × 844' },
  { id: 'tablet', label: 'Tablet', detail: '768 × 1024' }, { id: 'desktop', label: 'Desktop', detail: '1280 × 800' },
  { id: 'fit', label: 'Fit', detail: 'Responsive' },
];

interface HeadingProps { projectName: string; result: ProjectResult; actions: ReactNode; onHide(): void }
function PreviewHeading({ projectName, result, actions, onHide }: HeadingProps) {
  const { target, url } = result;
  const detailsId = useId();
  const detailsTrigger = useRef<HTMLButtonElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const status = result.listener ? 'Attached' : result.status === 'running' ? 'Running' : 'Environment';
  const statusDetail = result.listener ? 'Connected to an existing server' : result.status === 'running' ? 'Process started by Canvas' : 'Environment URL';
  return <div className="run-preview-titlebar">
    <div className="run-preview-identity">
      <strong title={projectName}>{projectName}</strong>
      <span className="run-preview-status" title={statusDetail} data-live={result.status === 'running' || undefined}>{status}</span>
    </div>
    <button type="button" ref={detailsTrigger} className="run-icon-button" aria-label="Run details and actions" title="Run details and actions"
      popoverTarget={detailsId} aria-controls={detailsId} aria-expanded={detailsOpen} aria-haspopup="menu"
      onKeyDown={openMenuOnArrow}><CardIcon name="ellipsis"/></button>
    <MenuSurface id={detailsId} anchorRef={detailsTrigger} className="run-preview-menu is-end"
      label="Run details and actions" onClick={e => { if ((e.target as Element).closest('[role="menuitem"]')) closeMenu(e.currentTarget); }}
      onToggle={e => setDetailsOpen(e.newState === 'open')}>
      {() => <>
        <div className="run-launch-details">
          <strong>{projectName}</strong>
          <dl>
            {projectName !== target.name && <><dt>Target</dt><dd>{target.name}</dd></>}
            {target.type !== 'url' && <><dt>Configured command</dt><dd>{target.command}</dd></>}
            {target.type !== 'url' && target.cwd && <><dt>Working directory</dt><dd>{target.cwd}</dd></>}
            <dt>Preview URL</dt><dd>{url}</dd>
          </dl>
        </div>
        {actions}
      </>}
    </MenuSurface>
    <button type="button" className="run-icon-button" aria-label="Hide run result" title="Hide run result" onClick={onHide}><ToolGlyph path="m4 4 8 8M12 4l-8 8"/></button>
  </div>;
}

export function RunPreview({ root, result, projectName, actions, onHide, panelRef }: { root: string; panelRef: RefObject<HTMLElement | null> } & HeadingProps) {
  const { instance, url, target } = result;
  const key = prefsKey(root, target.id);
  const [prefs, setPrefs] = useState(() => readFrame(key));
  const [draft, setDraft] = useState<FramePrefs | null>(null);
  const save = (value: FramePrefs) => { setDraft(null); setPrefs(value); writeFrame(key, value); };
  const [place, setPlace] = useState<Place>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const home = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const context = useContext(RunBoard);
  const register = context?.register;
  const docked = place === 'right' || place === 'left';
  const tile = place && typeof place === 'object' && place.zone !== null ? place : null;
  const free = place && typeof place === 'object' && place.zone === null ? place : null;
  const board = home.current?.closest<HTMLElement>('.board') ?? null;
  const host = docked ? document.body : free ? board : tile ? slot : null;
  const [capacity, setCapacity] = useState(390);
  const [heightLimit, setHeightLimit] = useState(Infinity);
  const resizeSlot = useRef<ZonePlace | null>(null);
  const [box, setBox] = useState({ width: 300, height: 400 });
  const [state, setState] = useState<PreviewState>({ url: null, canGoBack: false, loading: true, error: null });
  const hint = target.device ?? state.device ?? 'desktop';
  const settings = draft ?? prefs;
  const geometry = frameGeometry(settings, hint, capacity, heightLimit);
  const { width, height } = geometry.frame;
  const viewport = useMemo(() => ({ ...geometry.viewport }), [geometry.viewport.width, geometry.viewport.height]);
  const [guest] = useState(() => new RunGuest());
  const [muted, setMuted] = useState(false);
  const audioLabel = muted ? 'Unmute preview audio' : 'Mute preview audio';
  const attachFrame = useCallback((node: HTMLDivElement | null) => {
    frame.current = node;
    guest.place(node);
  }, [guest]);
  const command = useCallback((cmd: RunPreviewCommand) =>
    window.canvas!.projectRunPreview(instance, root, cmd), [root, instance]);
  const scale = settings.actual ? 1 : width / viewport.width;
  useLayoutEffect(() => { guest.size(viewport.width, viewport.height, scale); }, [guest, viewport, scale]);
  useLayoutEffect(() => {
    if (frame.current) return watchRunVisibility(frame.current, visible => { void command({ kind: 'visible', visible }).catch(() => {}); });
  }, [command, host]);
  useLayoutEffect(() => {
    const zone = home.current?.closest<HTMLElement>('.zone')?.dataset.zoneId;
    if (!register || !zone) return;
    let saved: unknown;
    try { saved = JSON.parse(localStorage.getItem(key + ':outside') ?? 'null'); } catch { /* First slot. */ }
    setPlace(isItemPlace(saved) && saved.zone === zone && saved.outside ? saved : zonePlace(zone, 0, 0));
  }, [register, key]);
  useEffect(() => {
    if (!place) return;
    try {
      if (tile?.outside) localStorage.setItem(key + ':outside', JSON.stringify(tile));
      else localStorage.removeItem(key + ':outside');
    } catch { /* Keep this window's placement. */ }
  }, [place, key, tile]);
  useLayoutEffect(() => {
    const parent = home.current!;
    const shell = panelRef.current;
    const measure = () => {
      // Inline-size containment keeps the guest from determining the zone's own width.
      const zone = slot?.closest<HTMLElement>('.zone');
      const available = (zone?.querySelector<HTMLElement>(':scope > .cards')?.clientWidth || parent.clientWidth) - panelBorderWidth;
      setCapacity(docked ? Math.min(960, window.innerWidth - 16 - panelBorderWidth) : free || (tile && settings.frame) ? 2400 : Math.max(1, available));
      setHeightLimit(docked ? Math.max(180, window.innerHeight - 170) : Infinity);
      if (shell) {
        const width = shell.offsetWidth, height = shell.offsetHeight;
        const anchor = resizeSlot.current;
        if (anchor) {
          const hand = itemLive.get();
          if (hand?.id !== instance || hand.size?.width !== width || hand.size.height !== height) {
            itemLive.set({ id: instance, home: anchor.zone, anchor, size: { width, height } });
          }
        } else setBox(last => last.width === width && last.height === height ? last : { width, height });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    const cards = slot?.closest('.zone')?.querySelector(':scope > .cards');
    if (cards) observer.observe(cards);
    if (shell) observer.observe(shell);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [place, host, panelRef, docked, free, tile, slot, instance, !!settings.frame, !!draft]);
  useLayoutEffect(() => {
    if (register && tile) register(instance, { id: instance, ...tile, ...box, host: setSlot });
    return () => { if (register && tile) register(instance, null); };
  }, [register, instance, tile, box]);
  useEffect(() => {
    let live = true;
    const offGuest = window.canvas!.onRunGuest(instance, event => {
      if ('focus' in event) panelRef.current?.focus({ preventScroll: true });
      else guest.open(event);
    });
    const off = window.canvas!.onRunPreview(instance, s => { if (live) setState(s); });
    void command({ kind: 'open' }).then(s => { if (live) setState(s); }, (e: Error) => {
      if (live) setState(s => ({ ...s, loading: false, error: e.message }));
    });
    return () => { live = false; off(); offGuest(); guest.close(); if (itemLive.get()?.id === instance) itemLive.set(null); void command({ kind: 'clear' }).catch(() => {}); };
  }, [command, url, instance, guest, panelRef]);
  const attempts = useRef(0);
  const reload = useCallback(() => {
    void command({ kind: 'reload' }).then(setState, (e: Error) => setState(s => ({ ...s, error: e.message })));
  }, [command]);
  useEffect(() => {
    if (result.status !== 'running' || state.error !== 'ERR_CONNECTION_REFUSED' || attempts.current >= 8) return;
    const timer = setTimeout(() => { attempts.current++; reload(); }, Math.min(250 * 2 ** attempts.current, 3000));
    return () => clearTimeout(timer);
  }, [state, result.status, reload]);

  const move = (next: Place) => {
    if (!prefs.frame) save({ ...prefs, frame: geometry.frame, viewport });
    if (panelRef.current) panelRef.current.style.translate = '';
    const zone = home.current?.closest<HTMLElement>('.zone')?.dataset.zoneId;
    setPlace(next ?? (zone && register ? zonePlace(zone, 0, 0) : null));
    requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));
  };
  const drag = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button,select,a,.pv-frame,[popover]')) return;
    const ws = home.current?.closest<HTMLElement>('.workspace');
    const el = panelRef.current;
    if (!context || !ws || !el) return;
    e.preventDefault();
    let edge: 'left' | 'right' | null = null;
    moveBoardItem(e.nativeEvent, e.currentTarget, el, ws, context.view, {
      id: instance, home: el.closest<HTMLElement>('.zone')?.dataset.zoneId ?? null, screenTranslation: docked,
      width: el.offsetWidth, height: el.offsetHeight,
      createGhost() { const ghost = document.createElement('div'); ghost.textContent = target.name; return ghost; },
      handoffAt(x) { edge = x <= 32 ? 'left' : x >= innerWidth - 32 ? 'right' : null; return edge ? ws : null; },
      onComposer() { if (edge) move(edge); }, onPlace: move,
    });
  };
  const resize = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    context?.view.hold();
    const grip = e.currentTarget;
    const k = grip.getBoundingClientRect().width / grip.offsetWidth || 1;
    const next = (dx: number, dy: number) => resizeFrame(prefs, geometry, dx / k, dy / k);
    const anchor = tile && resizeAnchor(grip);
    const finish = () => {
      resizeSlot.current = null;
      if (itemLive.get()?.id === instance) itemLive.set(null);
    };
    trackDrag(e.nativeEvent, grip, { frameMoves: true,
      onMove: (x, y) => { resizeSlot.current = anchor ?? null; setDraft(next(x, y)); },
      onDrop: (x, y) => { finish(); if (anchor) setPlace(anchor); save(next(x, y)); },
      onCancel: () => { finish(); setDraft(null); },
    });
  };
  const resizeOnArrow = (e: KeyboardEvent<HTMLButtonElement>) => {
    const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (delta) { e.preventDefault(); e.stopPropagation(); save(resizeFrame(prefs, geometry, delta[0]!, delta[1]!)); }
  };
  const failure = state.error && loadFailure(state.error, url ?? null);
  const selection = prefs.device ?? 'auto';
  const presetLabel = choices.find(c => c.id === (selection === 'auto' ? hint : selection))!.label;
  const section = <section className={'project-run run-device-panel preview-window' + (docked ? ' run-preview-dock side-panel is-' + place : '')}
    ref={panelRef} data-free-run-preview={free ? '' : undefined} tabIndex={-1} data-no-pan data-run-root={root} aria-label={target.name + ' result'}
    style={{ width: width + panelBorderWidth, ...(free && { position: 'absolute', left: free.x, top: free.y }) }}
    onPointerDown={drag}>
    <header title="Drag to move or dock the preview. Hold Space to pan the board." className={docked ? 'run-device-head side-head' : 'run-device-head'}>
      <PreviewHeading projectName={projectName} result={result} actions={actions} onHide={onHide}/>
      <div className="run-device-tools">
        <div className="run-device-settings" role="group" aria-label="Viewport settings">
          <Dropdown label="Preview device" value={selection} display={presetLabel} options={choices}
            onChange={v => save({ device: v === 'auto' ? undefined : v as RunDevice, actual: prefs.actual,
              ...(v === 'fit' && { frame: geometry.frame }) })}/>
          <button type="button" title="Rotate viewport" aria-label="Rotate viewport" onClick={() => save(rotateFrame(prefs))}><ToolGlyph path="M3 8.5V4h4.5M3.1 4.2a5.5 5.5 0 1 1-.3 7.2M6 7h4v5H6z"/></button>
          <Dropdown label="Preview zoom" value={prefs.actual ? '100' : 'fit'} options={[{ id: 'fit', label: 'Fit' }, { id: '100', label: '100%' }]}
            display={prefs.actual ? '100%' : Math.round(100 * width / viewport.width) + '%'} onChange={v => save({ ...prefs, actual: v === '100' })}/>
        </div>
        <div className="run-page-actions" role="group" aria-label="Preview actions">
          <button type="button" aria-label={audioLabel} title={audioLabel} aria-pressed={muted} onClick={() => {
            guest.setAudioMuted(!muted);
            setMuted(!muted);
          }}><ToolGlyph path={'M2 6h3l4-3v10l-4-3H2z ' + (muted ? 'M11 6l4 4m0-4-4 4' : 'M11 5.5a4 4 0 0 1 0 5m2-7a7 7 0 0 1 0 9')}/></button>
          <button type="button" title="Reload preview" aria-label="Reload preview" onClick={reload}><ToolGlyph path="M13.5 2.5V7H9M13.3 6.7a5.5 5.5 0 1 0-.6 5"/></button>
          <button type="button" title="Open in browser" aria-label="Open in browser" onClick={() => { const address = state.url || url; if (address && /^https?:\/\//i.test(address)) void window.canvas?.openExternal(address); }}><ToolGlyph path="M9 2h5v5m-.4-4.6-7 7M6.5 4H3v9h9V9.5"/></button>
          <button type="button" title={docked ? 'Return to zone' : 'Dock preview'} aria-label={docked ? 'Return to zone' : 'Dock preview'} onClick={() => move(docked ? null : 'right')}><CardIcon name={docked ? 'board' : 'sidebar'}/></button>
          <button className="run-size-grip" type="button" aria-label="Resize preview" title="Resize preview · Drag or use arrow keys" onPointerDown={resize}
            onKeyDown={resizeOnArrow}><ToolGlyph path="m3 13 10-10M3 9v4h4m2-10h4v4"/></button>
        </div>
      </div>
    </header>
    {/* A locked device can grow under the pointer during resize. Keep the release on the host. */}
    <div className="run-viewport side-solid" tabIndex={settings.actual ? 0 : undefined} style={{ width, height, pointerEvents: draft ? 'none' : undefined }}>
      <div className="pv-frame" ref={attachFrame} data-load-error={failure ? true : undefined} aria-label={target.name + ' web preview'} style={{
        width: settings.actual ? viewport.width : width, height: settings.actual ? viewport.height : height,
      }}>
        {failure ? <div className="pv-failure" role="status"><strong>{failure.title}</strong><p>{failure.detail}</p>
          <button type="button" onClick={reload}>Retry preview</button></div> : state.loading && <span className="pv-note">Opening page…</span>}
      </div>
    </div>
    {!docked && <button type="button" className="run-corner-grip" aria-label="Resize from bottom-right corner"
      title="Drag to resize, or use arrow keys" onPointerDown={resize} onKeyDown={resizeOnArrow}>
      <ToolGlyph path="m3 13 10-10m-5 10 5-5"/>
    </button>}
  </section>;
  return <><div className="run-preview-home" ref={home} style={{ minWidth: !place && settings.frame ? settings.frame.width + panelBorderWidth : undefined }}>{!host && section}</div>{host && createPortal(section, host)}</>;
}
