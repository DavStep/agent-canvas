import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { regionOf, type MediaArtifact, type Region } from '../../../shared/artifacts.ts';
import { wheelZoomFactor } from './evidence.ts';

type Point = { x: number; y: number };
const centre = { x: 0, y: 0 };
const clamp = (n: number, range: number) => Math.max(-range, Math.min(range, n));

export function ZoomImage({ media, src, marks, onRegion, marking, onFail }: {
  media: Pick<MediaArtifact, 'name' | 'caption' | 'width' | 'height'>; src: string; marks: ReactNode; onRegion(r: Region): void; marking: boolean; onFail(): void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState({ width: 1, height: 1 });
  const [size, setSize] = useState({ width: media.width ?? 1, height: media.height ?? 1 });
  const [scale, setScale] = useState<number | null>(null);
  const [offset, setOffset] = useState(centre);
  const [selection, setSelection] = useState<Region | null>(null);
  const drag = useRef<{ start: Point; offset: Point; region: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const resize = () => setSpace({ width: el.clientWidth, height: el.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const fit = Math.min(space.width / size.width, space.height / size.height);
  const actual = scale ?? fit;
  const width = size.width * actual, height = size.height * actual;
  const bounds = { x: Math.max(0, (width - space.width) / 2), y: Math.max(0, (height - space.height) / 2) };
  const x = clamp(offset.x, bounds.x), y = clamp(offset.y, bounds.y);
  function zoom(to: number | null, at: Point = centre) {
    if (to === null) { setScale(null); setOffset(centre); return; }
    const next = Math.max(Math.min(0.1, fit), Math.min(Math.max(8, fit), to));
    setOffset({ x: clamp(at.x - (at.x - x) * next / actual, Math.max(0, (size.width * next - space.width) / 2)),
      y: clamp(at.y - (at.y - y) * next / actual, Math.max(0, (size.height * next - space.height) / 2)) });
    setScale(next);
  }
  const onWheel = useRef<(e: WheelEvent) => void>(() => {});
  onWheel.current = e => {
    e.preventDefault();
    const r = viewport.current!.getBoundingClientRect();
    zoom(actual * wheelZoomFactor(e), { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 });
  };
  useEffect(() => {
    const el = viewport.current!;
    const wheel = (e: WheelEvent) => onWheel.current(e);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const relative = (e: PointerEvent<HTMLElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  return <>
    <div className="af-inspect" ref={viewport} tabIndex={0} aria-label="Image viewport" title="Scroll to zoom, drag to pan, double-click for actual size. Alt and arrow keys pan."
      onKeyDown={e => {
        if (!e.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        setOffset({ x: clamp(x + (e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0), bounds.x),
          y: clamp(y + (e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0), bounds.y) });
      }}>
      <div className={'af-stage-frame' + (marking ? ' is-marking' : '')} style={{ width, height, left: (space.width - width) / 2 + x, top: (space.height - height) / 2 + y }}
        onDoubleClick={e => { if (!marking) { const r = viewport.current!.getBoundingClientRect(); zoom(scale === 1 ? null : 1, { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }); } }}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return;
          e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { start: marking ? relative(e) : { x: e.clientX, y: e.clientY }, offset: { x, y }, region: marking };
        }}
        onPointerMove={e => {
          const d = drag.current;
          if (!d || !e.isPrimary) return;
          if (d.region) setSelection(regionOf(d.start, relative(e), 0.001));
          else setOffset({ x: clamp(d.offset.x + e.clientX - d.start.x, bounds.x), y: clamp(d.offset.y + e.clientY - d.start.y, bounds.y) });
        }}
        onPointerUp={e => {
          if (!e.isPrimary) return;
          const d = drag.current; drag.current = null; setSelection(null);
          if (d?.region) { const r = regionOf(d.start, relative(e)); if (r) onRegion(r); }
        }} onLostPointerCapture={() => { drag.current = null; setSelection(null); }}>
        <img data-testid="region-surface" src={src} alt={media.caption || media.name} draggable={false} onError={onFail}
          onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />
        <div className="af-stage-draw">{marks}{selection && <RegionMark region={selection} />}</div>
      </div>
    </div>
    <div className="af-zoom" role="group" aria-label="Image zoom">
      <button onClick={() => zoom(null)} aria-pressed={scale === null}>Fit</button>
      <button onClick={() => zoom(actual / 1.4)} aria-label="Zoom out">−</button>
      <button onClick={() => zoom(1)} title="Actual size" aria-label="Actual size">{Math.round(actual * 100)}%</button>
      <button onClick={() => zoom(actual * 1.4)} aria-label="Zoom in">+</button>
    </div>
  </>;
}

export function RegionMark({ region: r, n, lit }: { region: Region; n?: number; lit?: boolean }) {
  return <span aria-hidden="true" data-testid="region-mark" className={'af-region' + (n ? '' : ' is-draft') + (lit ? ' is-lit' : '')}
    style={{ left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' }}>{n && <b>{n}</b>}</span>;
}
