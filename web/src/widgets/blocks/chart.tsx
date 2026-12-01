// Charts of the kit (docs/widget-kit.md, "Charts"): line, column, bar and donut, hand-written SVG
// drawn at the width the chart has (so text never scales), horizontal hairlines only, series in
// the kit's colour order, a tooltip on hover. A new chart draws itself in (motion.css: lines draw,
// columns and bars grow, the donut sweeps); later changes move the marks to their new values.
//
// Chart marks follow voicestage's widget spec (docs/widget-spec.md) by snek-git, used with
// permission. See NOTICE.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { Empty } from '../kit/Empty.tsx';
import { formatValue } from '../kit/format.ts';
import { reducedMotion } from '../kit/motion.ts';
import { subscribe } from '../kit/ticker.ts';
import { seriesColor, toneColor } from '../kit/colors.ts';
import { Tooltip } from '../kit/Tooltip.tsx';
import { useWidgetData } from '../data.tsx';

type Chart = Extract<Block, { type: 'chart' }>;
type Item = { label: string; value: number; display?: string; tone?: Parameters<typeof toneColor>[0] };
/** An item's colour: its state's when it has a tone, else the series colour of its place. */
const itemColor = (it: Item | undefined, i: number) => (it?.tone ? toneColor(it.tone) : seriesColor(i));
type Series = { label: string; values: number[] };

const HEIGHT = 150;
const PAD = { top: 18, bottom: 22 };
const REFLOW_MS = 280;
/** The value axis: a round step (1, 2 or 5 × 10ⁿ) and the top and bottom on it, from the lowest
    value (0 or below) to the highest, two or three steps across. */
export function niceScale(top: number, bottom = 0): { max: number; min: number; step: number } {
  const hi = Math.max(0, top);
  const lo = Math.min(0, bottom);
  if (!(hi - lo > 0)) return { max: 3, min: 0, step: 1 };
  const raw = (hi - lo) / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Number(([1, 2, 5, 10].find((s) => raw / p <= s + 1e-9)! * p).toPrecision(12));
  const on = (k: number) => Number((k * step).toPrecision(12)) || 0;
  return { max: on(Math.ceil(hi / step - 1e-9)), min: on(Math.floor(lo / step + 1e-9)), step };
}

/** A category label short enough to sit under its slot (the tooltip has it whole). */
const short = (c: string) => (c.length > 12 ? `${c.slice(0, 11)}…` : c);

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

/** Values that move to new ones over REFLOW_MS when the data changes (not on first draw, nor when
    the number of points changes). */
function useMoving(target: number[][]): number[][] {
  const [shown, setShown] = useState(target);
  const last = useRef(target);
  const sig = JSON.stringify(target);
  useEffect(() => {
    const from = last.current;
    const to = target;
    // A different number of points has nothing to move from: it is drawn as it is now.
    const sameShape = from.length === to.length && from.every((s, i) => s.length === to[i]!.length);
    if (reducedMotion() || !sameShape || JSON.stringify(from) === sig) { last.current = to; setShown(to); return; }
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
  return <Plot kind={block.kind} categories={categories} series={series} fmt={fmt} animate={animate} title={block.title}
    items={block.series ? undefined : items} />;
}

function Plot({ kind, categories, series, fmt, animate, title, items }: {
  kind: 'line' | 'column'; categories: string[]; series: Series[]; fmt: (v: number) => string; animate: boolean; title?: string;
  /** The items a single series came from, for their state colours. */
  items?: Item[];
}) {
  const box = useRef<HTMLElement>(null);
  const width = useWidth(box);
  const [hover, setHover] = useState<number | null>(null);
  const tipId = useId();
  // The keyboard reads the chart a point at a time: focus shows the first, arrows move, Home and End jump.
  const onKey = (e: KeyboardEvent) => {
    const last = categories.length - 1;
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(last, (hover ?? -1) + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(0, (hover ?? 1) - 1)
        : e.key === 'Home' ? 0 : e.key === 'End' ? last : e.key === 'Escape' ? null : undefined;
    if (to === undefined) return;
    e.preventDefault();
    setHover(to);
  };
  const values = useMoving(series.map((s) => s.values));
  const all = values.flat();
  // The scale follows the data as drawn, so it settles once a change has moved.
  const { max, min, step } = niceScale(Math.max(0, ...all), Math.min(0, ...all));
  // Gridlines on the step, above and below zero (zero itself is the baseline).
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, k) => Number((min + k * step).toPrecision(12))).filter((t) => t !== 0);
  const n = Math.max(1, categories.length);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - ((v - min) / (max - min)) * plotH;
  // The value labels get their own gutter at the left, so no mark covers them.
  const gutter = Math.max(24, Math.ceil(Math.max(...ticks.map((t) => fmt(t).length)) * 6.4) + 8);
  const slot = (width - gutter) / n;
  const x = (i: number) => gutter + slot * i + slot / 2;
  // Category labels are spaced by how long they are, so they never run into each other.
  const labelW = Math.max(...categories.map((c) => short(c).length)) * 6.2 + 12;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((width - gutter) / Math.max(40, labelW)))));
  const highest = Math.max(...series.flatMap((s) => s.values));
  const summary = `${kind === 'line' ? 'Line' : 'Column'} chart${title ? ` of ${title}` : ''}: ${categories.length} points, highest ${fmt(highest)}`;
  const colW = Math.min(28, slot * 0.6) / series.length;
  return (
    <figure ref={box} className={`wk-chart is-${kind}`} data-arrive={animate ? '' : undefined} onPointerLeave={() => setHover(null)}
      tabIndex={0} aria-label={`${summary}. Arrow keys read each point.`} aria-describedby={hover !== null ? tipId : undefined}
      onFocus={() => setHover((h) => h ?? 0)} onBlur={() => setHover(null)} onKeyDown={onKey}>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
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
          const h = v !== 0 ? Math.max(2, Math.abs(y(0) - y(v))) : 0;
          const r = Math.min(3, colW / 3);
          // A column stands up from zero, or hangs down from it below zero.
          return <path key={`${si}-${i}`} className={v < 0 ? 'wk-col is-neg' : 'wk-col'}
            d={v < 0 ? bottomRounded(cx + 0.5, y(0), Math.max(1, colW - 1), h, r) : topRounded(cx + 0.5, y(0) - h, Math.max(1, colW - 1), h, r)}
            style={{ fill: items ? itemColor(items[i], si) : seriesColor(si), '--i': i, opacity: hover === null || hover === i ? 1 : 0.5 } as CSSProperties} />;
        }))}
        {kind === 'line' && values.map((vs, si) => (
          <g key={si} className="wk-line" style={{ color: seriesColor(si) } as CSSProperties}>
            {vs.length > 1 && <path d={vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} pathLength={1} />}
            {vs.length > 0 && <circle cx={x(vs.length - 1)} cy={y(vs[vs.length - 1]!)} r={3.5} />}
            {hover !== null && vs[hover] !== undefined && hover !== vs.length - 1 && <circle className="is-hover" cx={x(hover)} cy={y(vs[hover]!)} r={3.5} />}
          </g>
        ))}
        {categories.map((c, i) => {
          if (!((i % every === 0 && n - 1 - i >= every) || i === n - 1)) return null;
          // The first and last labels keep inside the chart when they are wider than their slot.
          const wide = labelW > slot;
          const anchor = wide && i === 0 && n > 1 ? 'start' : wide && i === n - 1 && n > 1 ? 'end' : 'middle';
          const tx = anchor === 'start' ? gutter : anchor === 'end' ? width : x(i);
          return <text key={i} className="wk-tick" x={tx} y={HEIGHT - 6} textAnchor={anchor} aria-hidden="true">{short(c)}</text>;
        })}
        {categories.map((_, i) => <rect key={`hit-${i}`} className="wk-hit" x={gutter + slot * i} y={0} width={slot} height={HEIGHT} onPointerEnter={() => setHover(i)} />)}
      </svg>
      {hover !== null && (
        <Tooltip id={tipId} x={(x(hover) / width) * 100} y={Math.min(...values.map((vs) => y(vs[hover] ?? 0)))} title={categories[hover]}
          rows={series.map((s, si) => ({ color: seriesColor(si), label: s.label, value: fmt(s.values[hover] ?? 0) }))} />
      )}
      <table className="wk-sr">
        <caption>{title ?? summary}</caption>
        <thead><tr><th scope="col">Point</th>{series.map((s, si) => <th key={si} scope="col">{s.label}</th>)}</tr></thead>
        <tbody>{categories.map((c, i) => <tr key={i}><th scope="row">{c}</th>{series.map((s, si) => <td key={si}>{fmt(s.values[i] ?? 0)}</td>)}</tr>)}</tbody>
      </table>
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

/** A column below zero, its bottom corners rounded. */
function bottomRounded(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
}

function Bars({ items, fmt, animate }: { items: Item[]; fmt: (v: number) => string; animate: boolean }) {
  const values = useMoving([items.map((i) => i.value)])[0] ?? [];
  const max = Math.max(1e-9, ...values.map(Math.abs));
  return (
    <ul className="wk-bars" data-arrive={animate ? '' : undefined}>
      {items.map((it, i) => (
        <li key={i} className="wk-bar-row" style={{ '--i': i } as CSSProperties}>
          <span className="wk-bar-label" title={it.label}>{it.label}</span>
          <span className="wk-bar-track"><span className="wk-bar" style={{ transform: `scaleX(${Math.max(0.02, Math.abs(values[i] ?? 0) / max)})`, background: it.tone ? toneColor(it.tone) : seriesColor(0) }} /></span>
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
            style={{ stroke: itemColor(items[i], i), '--i': i } as CSSProperties} />;
          at += share;
          return el;
        })}
        <text x={60} y={62} textAnchor="middle" className="wk-donut-total">{formatValue(shownTotal)}</text>
        <text x={60} y={78} textAnchor="middle" className="wk-donut-unit">{unit?.trim() || 'total'}</text>
      </svg>
      <ul className="wk-legend-rows">
        {items.map((it, i) => (
          <li key={i}><i style={{ background: itemColor(it, i) }} /><span className="wk-legend-label">{it.label}</span>
            <span className="wk-legend-value">{it.display ?? formatValue(it.value)}</span>
            <span className="wk-legend-share">{shownTotal > 0 ? `${Math.round((Math.max(0, it.value) / shownTotal) * 100)}%` : '–'}</span></li>
        ))}
      </ul>
    </figure>
  );
}
