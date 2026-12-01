// Charts of the kit (docs/widget-kit.md, "Charts"): line, column, bar and donut, hand-written SVG
// drawn at the width the chart has (so text never scales), horizontal hairlines only, series in
// the kit's colour order, a tooltip on hover. A new chart draws itself in (motion.css: lines draw,
// columns and bars grow, the donut sweeps); later changes move the marks to their new values.
//
// Chart marks follow voicestage's widget spec (docs/widget-spec.md) by snek-git, used with
// permission. See NOTICE.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { Empty } from '../kit/Empty.tsx';
import { formatValue } from '../kit/format.ts';
import { reducedMotion } from '../kit/motion.ts';
import { subscribe } from '../kit/ticker.ts';
import { seriesColor } from '../kit/colors.ts';
import { Tooltip } from '../kit/Tooltip.tsx';
import { useWidgetData } from '../data.tsx';

type Chart = Extract<Block, { type: 'chart' }>;
type Item = { label: string; value: number; display?: string };
type Series = { label: string; values: number[] };

const HEIGHT = 150;
const PAD = { top: 18, bottom: 22 };
const REFLOW_MS = 280;
const STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** The top of the scale: the value rounded up to a step a person reads easily. */
export function niceMax(n: number): number {
  if (!(n > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  const f = n / p;
  const step = STEPS.find((s) => f <= s + 1e-9) ?? 10;
  return Number((step * p).toPrecision(12));
}

/** The value axis: a top and a round step (1, 2 or 5 × 10ⁿ) giving two or three gridlines. */
export function niceScale(n: number): { max: number; step: number } {
  if (!(n > 0)) return { max: 3, step: 1 };
  const raw = n / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Number(([1, 2, 5, 10].find((s) => raw / p <= s + 1e-9)! * p).toPrecision(12));
  return { max: Number((Math.ceil(n / step - 1e-9) * step).toPrecision(12)), step };
}

/** The width the chart has, read as it changes. */
function useWidth(ref: RefObject<HTMLElement | null>, fallback = 400): number {
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.clientWidth > 0) setW(el.clientWidth);
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(([e]) => { const cw = Math.round(e!.contentRect.width); if (cw > 0) setW(cw); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** Values that move to new ones over REFLOW_MS when the data changes (not on first draw). */
function useMoving(target: number[][]): number[][] {
  const [shown, setShown] = useState(target);
  const last = useRef(target);
  const sig = JSON.stringify(target);
  useEffect(() => {
    const from = last.current;
    const to = target;
    if (reducedMotion() || JSON.stringify(from) === sig) { last.current = to; setShown(to); return; }
    let t0: number | null = null;
    return subscribe((now) => {
      if (t0 === null) t0 = now === Infinity ? 0 : now;
      const p = now === Infinity ? 1 : Math.min(1, (now - t0) / REFLOW_MS);
      const e = 1 - (1 - p) ** 3;
      const cur = to.map((s, i) => s.map((v, j) => (from[i]?.[j] ?? 0) + (v - (from[i]?.[j] ?? 0)) * e));
      last.current = p >= 1 ? to : cur;
      setShown(p >= 1 ? to : cur);
      return p < 1;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return shown.length === target.length && shown.every((s, i) => s.length === target[i]!.length) ? shown : target;
}

export function ChartBlock({ block, animate = false }: { block: Chart; animate?: boolean }) {
  const data = useWidgetData();
  const usage = block.usage ? data?.usageFor?.(block.usage) ?? null : null;
  const kind = block.usage || block.unit === 'tokens' ? 'compact' : undefined;
  const items: Item[] = useMemo(() => (block.usage
    ? (usage?.days ?? []).map((d) => ({ label: d.day.slice(5).replace('-', '/'), value: d.work + d.overhead }))
    : block.items ?? []), [block.usage, block.items, usage]);
  const categories = block.categories ?? items.map((i) => i.label);
  const series: Series[] = block.series ?? (items.length ? [{ label: block.title ?? (kind === 'compact' ? 'Tokens' : 'Value'), values: items.map((i) => i.value) }] : []);
  const unit = block.unit === 'tokens' ? undefined : block.unit;
  const fmt = (v: number) => formatValue(v, kind, unit);

  if (block.usage && !usage) return <Empty shape="chart" text="Reading usage…" loading />;
  if (block.kind === 'donut') return items.length ? <Donut items={items} unit={block.unit} animate={animate} /> : <Empty shape="chart" text="No data yet." />;
  if (block.kind === 'bar') return items.length ? <Bars items={items} fmt={fmt} animate={animate} /> : <Empty shape="rows" text="No data yet." />;
  if (!series.length || !categories.length || series.every((s) => s.values.length === 0)) return <Empty shape="chart" text="No data yet." />;
  return <Plot kind={block.kind} categories={categories} series={series} fmt={fmt} animate={animate} title={block.title} />;
}

function Plot({ kind, categories, series, fmt, animate, title }: {
  kind: 'line' | 'column'; categories: string[]; series: Series[]; fmt: (v: number) => string; animate: boolean; title?: string;
}) {
  const box = useRef<HTMLElement>(null);
  const width = useWidth(box);
  const [hover, setHover] = useState<number | null>(null);
  const values = useMoving(series.map((s) => s.values));
  const all = values.flat();
  // The scale follows the data as drawn, so it settles once a change has moved.
  const { max, step } = niceScale(Math.max(0, ...all));
  const ticks = Array.from({ length: Math.round(max / step) }, (_, k) => Number(((k + 1) * step).toPrecision(12)));
  const n = Math.max(1, categories.length);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - (Math.max(0, v) / max) * plotH;
  // The value labels get their own gutter at the left, so no mark covers them.
  const gutter = Math.max(24, Math.ceil(Math.max(...ticks.map((t) => fmt(t).length)) * 6.4) + 8);
  const slot = (width - gutter) / n;
  const x = (i: number) => gutter + slot * i + slot / 2;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((width - gutter) / 56))));
  const highest = Math.max(...series.flatMap((s) => s.values));
  const summary = `${kind === 'line' ? 'Line' : 'Column'} chart${title ? ` of ${title}` : ''}: ${categories.length} points, highest ${fmt(highest)}`;
  const colW = Math.min(28, slot * 0.6) / series.length;
  return (
    <figure ref={box} className={`wk-chart is-${kind}`} data-arrive={animate ? '' : undefined} onPointerLeave={() => setHover(null)}>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={summary}>
        {ticks.map((t) => (
          <g key={t} className="wk-grid">
            <line x1={gutter} x2={width} y1={y(t)} y2={y(t)} />
            <text x={0} y={y(t) + 4} aria-hidden="true">{fmt(t)}</text>
          </g>
        ))}
        <line className="wk-base" x1={gutter} x2={width} y1={y(0)} y2={y(0)} />
        {hover !== null && <rect className="wk-band" x={gutter + slot * hover} y={PAD.top - 6} width={slot} height={plotH + 6} rx={6} />}
        {kind === 'column' && values.map((vs, si) => vs.map((v, i) => {
          const cx = x(i) - (colW * series.length) / 2 + colW * si;
          const h = v > 0 ? Math.max(2, y(0) - y(v)) : 0;
          return <path key={`${si}-${i}`} className="wk-col" d={topRounded(cx + 0.5, y(0) - h, Math.max(1, colW - 1), h, Math.min(3, colW / 3))}
            style={{ fill: seriesColor(si), '--i': i, opacity: hover === null || hover === i ? 1 : 0.5 } as CSSProperties} />;
        }))}
        {kind === 'line' && values.map((vs, si) => (
          <g key={si} className="wk-line" style={{ color: seriesColor(si) } as CSSProperties}>
            {vs.length > 1 && <path d={vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} pathLength={1} />}
            {vs.length > 0 && <circle cx={x(vs.length - 1)} cy={y(vs[vs.length - 1]!)} r={3.5} />}
            {hover !== null && vs[hover] !== undefined && hover !== vs.length - 1 && <circle className="is-hover" cx={x(hover)} cy={y(vs[hover]!)} r={3.5} />}
          </g>
        ))}
        {categories.map((c, i) => ((i % every === 0 && n - 1 - i >= every) || i === n - 1)
          ? <text key={i} className="wk-tick" x={x(i)} y={HEIGHT - 6} textAnchor="middle" aria-hidden="true">{c}</text> : null)}
        {categories.map((_, i) => <rect key={`hit-${i}`} className="wk-hit" x={gutter + slot * i} y={0} width={slot} height={HEIGHT} onPointerEnter={() => setHover(i)} />)}
      </svg>
      {hover !== null && (
        <Tooltip x={(x(hover) / width) * 100} y={Math.min(...values.map((vs) => y(vs[hover] ?? 0)))} title={categories[hover]}
          rows={series.map((s, si) => ({ color: seriesColor(si), label: s.label, value: fmt(s.values[hover] ?? 0) }))} />
      )}
      {series.length > 1 && (
        <figcaption className="wk-legend">{series.map((s, si) => <span key={si}><i style={{ background: seriesColor(si) }} />{s.label}</span>)}</figcaption>
      )}
    </figure>
  );
}

/** A column with its top corners rounded. */
function topRounded(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

function Bars({ items, fmt, animate }: { items: Item[]; fmt: (v: number) => string; animate: boolean }) {
  const values = useMoving([items.map((i) => i.value)])[0] ?? [];
  const max = Math.max(1e-9, ...values.map(Math.abs));
  return (
    <ul className="wk-bars" data-arrive={animate ? '' : undefined}>
      {items.map((it, i) => (
        <li key={it.label} className="wk-bar-row" style={{ '--i': i } as CSSProperties}>
          <span className="wk-bar-label" title={it.label}>{it.label}</span>
          <span className="wk-bar-track"><span className="wk-bar" style={{ transform: `scaleX(${Math.max(0.02, Math.abs(values[i] ?? 0) / max)})`, background: seriesColor(0) }} /></span>
          <span className="wk-bar-value">{it.display ?? fmt(it.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function Donut({ items, unit, animate }: { items: Item[]; unit?: string; animate: boolean }) {
  const values = useMoving([items.map((i) => Math.max(0, i.value))])[0] ?? [];
  const total = values.reduce((a, v) => a + v, 0);
  const shownTotal = items.reduce((a, i) => a + Math.max(0, i.value), 0);
  const GAP = items.length > 1 ? 1.2 : 0;
  let at = 0;
  return (
    <figure className="wk-donut" data-arrive={animate ? '' : undefined}>
      <svg width={120} height={120} viewBox="0 0 120 120" role="img" aria-label={`Donut chart: ${items.map((i) => `${i.label} ${i.value}`).join(', ')}`}>
        <circle className="wk-donut-track" cx={60} cy={60} r={48} />
        {values.map((v, i) => {
          const share = total > 0 ? (v / total) * 100 : 0;
          const el = <circle key={i} className="wk-donut-part" cx={60} cy={60} r={48} pathLength={100}
            strokeDasharray={`${Math.max(0, share - GAP)} 100`} strokeDashoffset={-at}
            style={{ stroke: seriesColor(i), '--i': i } as CSSProperties} />;
          at += share;
          return el;
        })}
        <text x={60} y={62} textAnchor="middle" className="wk-donut-total">{formatValue(shownTotal)}</text>
        <text x={60} y={78} textAnchor="middle" className="wk-donut-unit">{unit?.trim() || 'total'}</text>
      </svg>
      <ul className="wk-legend-rows">
        {items.map((it, i) => (
          <li key={it.label}><i style={{ background: seriesColor(i) }} /><span className="wk-legend-label">{it.label}</span>
            <span className="wk-legend-value">{it.display ?? formatValue(it.value)}</span>
            <span className="wk-legend-share">{shownTotal > 0 ? `${Math.round((Math.max(0, it.value) / shownTotal) * 100)}%` : '–'}</span></li>
        ))}
      </ul>
    </figure>
  );
}
