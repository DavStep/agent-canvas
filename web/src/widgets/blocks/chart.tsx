// Charts: line, column, bar, donut (restyled on the kit in the next step).
import { useMemo, useState } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { useWidgetData } from '../data.tsx';

const fmt = (v: unknown): string => (typeof v === 'number' ? (Math.abs(v) >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : String(Math.round(v * 100) / 100)) : v == null ? '' : String(v));
const short = (v: number): string => (Math.abs(v) >= 1e6 ? `${Math.round(v / 1e5) / 10}M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 100) / 10}K` : fmt(v));

// ---- charts ----

const W = 320;
const H = 140;
const PAD = { top: 16, right: 8, bottom: 22, left: 8 };

export function ChartBlock({ block }: { block: Extract<Block, { type: 'chart' }>; animate?: boolean }) {
  const data = useWidgetData();
  const [hover, setHover] = useState<number | null>(null);
  const unit = block.unit ? ` ${block.unit}` : '';
  // Bound: tokens by day from Settings → Usage.
  const usage = block.usage ? data?.usageFor?.(block.usage) ?? null : null;
  const items = useMemo(() => {
    if (block.usage) return (usage?.days ?? []).map((d): { label: string; value: number; display?: string } => ({ label: d.day.slice(5), value: d.work + d.overhead }));
    return block.items ?? [];
  }, [block.usage, block.items, usage]);
  const categories = block.categories ?? items.map((i) => i.label);
  const series = block.series ?? (items.length ? [{ label: block.title ?? 'Value', values: items.map((i) => i.value) }] : []);

  if (block.usage && !usage) return <p className="agui-empty">Loading usage…</p>;
  if (block.kind === 'donut') return <Donut items={items} unit={unit} />;
  if (block.kind === 'bar') {
    const max = Math.max(1e-9, ...items.map((i) => Math.abs(i.value)));
    return (
      <ul className="agui-bars" role="list">
        {items.map((it, i) => (
          <li key={i}><span className="agui-bar-label">{it.label}</span>
            <span className="agui-bar-track"><span className="agui-bar" style={{ width: `${Math.max(2, (Math.abs(it.value) / max) * 100)}%` }} /></span>
            <span className="agui-bar-value">{(it as { display?: string }).display ?? `${short(it.value)}${unit}`}</span></li>
        ))}
      </ul>
    );
  }
  const all = series.flatMap((s) => s.values);
  const max = Math.max(1e-9, ...all, 0);
  const min = Math.min(0, ...all);
  const n = Math.max(1, categories.length);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - ((v - min) / (max - min || 1)) * plotH;
  const slot = plotW / n;
  const x = (i: number) => PAD.left + slot * i + slot / 2;
  const tip = hover !== null ? `${categories[hover] ?? ''}: ${series.map((s) => `${series.length > 1 ? `${s.label} ` : ''}${short(s.values[hover] ?? 0)}${unit}`).join(', ')}` : null;
  return (
    <figure className="agui-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${block.kind} chart${block.title ? `: ${block.title}` : ''}`} onPointerLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} className="agui-grid" x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH * g} y2={PAD.top + plotH * g} />)}
        <line className="agui-axis" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        {block.kind === 'column' && series.map((s, si) => {
          // Columns: 55% of the slot, 48 at most, split between series; top corners round.
          const colW = Math.min(48, slot * 0.55) / series.length;
          return s.values.map((v, i) => {
            const cx = x(i) - (colW * series.length) / 2 + colW * si;
            const top = Math.min(y(v), y(0));
            return <rect key={`${si}-${i}`} className={`agui-mark s${si}${hover === i ? ' is-hover' : ''}`} x={cx} y={top} width={Math.max(1, colW - 1)} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={Math.min(4, colW / 3)} />;
          });
        })}
        {block.kind === 'line' && series.map((s, si) => (
          <g key={si} className={`agui-line s${si}`}>
            <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
            {s.values.length > 0 && <circle cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1]!)} r={4} />}
          </g>
        ))}
        {categories.map((c, i) => (n <= 8 || i === 0 || i === n - 1 || i % Math.ceil(n / 6) === 0)
          ? <text key={i} className="agui-tick" x={x(i)} y={H - 6} textAnchor="middle">{c}</text> : null)}
        {categories.map((_, i) => <rect key={`hit-${i}`} className="agui-hit" x={PAD.left + slot * i} y={0} width={slot} height={H} onPointerEnter={() => setHover(i)} />)}
      </svg>
      <figcaption className="agui-chart-foot">
        {series.length > 1 && <span className="agui-legend">{series.map((s, si) => <span key={si}><i className={`s${si}`} />{s.label}</span>)}</span>}
        <span className="agui-tip" aria-live="polite">{tip ?? (series.length === 1 && series[0]!.values.length ? `Last ${short(series[0]!.values[series[0]!.values.length - 1]!)}${unit}` : '')}</span>
      </figcaption>
    </figure>
  );
}

function Donut({ items, unit }: { items: { label: string; value: number; display?: string }[]; unit: string }) {
  const total = items.reduce((a, i) => a + Math.max(0, i.value), 0) || 1;
  const r = 46;
  const c = 2 * Math.PI * r;
  let at = 0;
  return (
    <figure className="agui-donut">
      <svg viewBox="0 0 120 120" role="img" aria-label="Donut chart">
        <circle className="agui-donut-track" cx="60" cy="60" r={r} />
        {items.map((it, i) => {
          const len = (Math.max(0, it.value) / total) * c;
          // A 2px gap in the card's colour between parts.
          const el = <circle key={i} className={`agui-donut-part s${i % 6}`} cx="60" cy="60" r={r} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-at} />;
          at += len;
          return el;
        })}
        <text x="60" y="58" textAnchor="middle" className="agui-donut-total">{short(total)}</text>
        <text x="60" y="74" textAnchor="middle" className="agui-donut-label">{unit.trim() || 'total'}</text>
      </svg>
      <ul className="agui-legend-rows">{items.map((it, i) => <li key={i}><i className={`s${i % 6}`} />{it.label}<span>{it.display ?? `${Math.round((Math.max(0, it.value) / total) * 100)}%`}</span></li>)}</ul>
    </figure>
  );
}

