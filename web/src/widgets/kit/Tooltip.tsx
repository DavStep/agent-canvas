// A chart's tooltip: a muted heading, then rows of swatch, name and value at the right.
export interface TipRow { color?: string; label: string; value: string }

/** `x` is a percentage of the chart's width: near either edge the tooltip opens inward, so it never
    leaves the card. */
export function Tooltip({ id, x, y, title, rows }: { id?: string; x: number; y: number; title?: string; rows: TipRow[] }) {
  const side = x < 30 ? ' is-start' : x > 70 ? ' is-end' : '';
  return (
    <div id={id} className={`wk-tip${side}`} role="tooltip" style={{ left: `${x}%`, top: y }}>
      {title && <div className="wk-tip-head">{title}</div>}
      {rows.map((r, i) => (
        <div key={i} className="wk-tip-row">
          {r.color && <i style={{ background: r.color }} />}<span>{r.label}</span><b>{r.value}</b>
        </div>
      ))}
    </div>
  );
}
