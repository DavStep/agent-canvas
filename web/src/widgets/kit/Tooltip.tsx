// A chart's tooltip: a muted heading, then rows of swatch, name and value at the right.
export interface TipRow { color?: string; label: string; value: string }

export function Tooltip({ x, y, title, rows }: { x: number; y: number; title?: string; rows: TipRow[] }) {
  return (
    <div className="wk-tip" role="tooltip" style={{ left: `${x}%`, top: y }}>
      {title && <div className="wk-tip-head">{title}</div>}
      {rows.map((r, i) => (
        <div key={i} className="wk-tip-row">
          {r.color && <i style={{ background: r.color }} />}<span>{r.label}</span><b>{r.value}</b>
        </div>
      ))}
    </div>
  );
}
