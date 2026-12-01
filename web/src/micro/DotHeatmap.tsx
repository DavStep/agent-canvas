// A heatmap as a grid of dots on a fixed pitch: an empty cell is a pin-prick, a busy one a full
// dot, in four steps of opacity in the neutral ink (micro.css, .l0 to .l4). Only the cell that is
// "now" takes the accent (--dot-now). Its dots switch on once in reading order as it arrives
// (motion.css); nothing loops. See docs/motion.md, "Micrographics".
import { memo, type CSSProperties } from 'react';

/** How many dots in reading order get their own switch-on step; the rest switch on with the last. */
const SWEEP_CAP = 40;

/** A level per cell: 0 for an empty cell (or one with no amount), else ceil(v / max * 4), 1 to 4. */
export function heatLevels(values: readonly (readonly number[])[]): number[][] {
  let max = 0;
  for (const row of values) for (const v of row) if (Number.isFinite(v) && v > max) max = v;
  return values.map(row => row.map(v => (max > 0 && Number.isFinite(v) && v > 0 ? Math.min(4, Math.ceil((v / max) * 4)) : 0)));
}

export type DotHeatmapProps = {
  values: readonly (readonly number[])[];
  /** What the map shows, for a screen reader. */
  label: string;
  rowLabels?: readonly string[];
  colLabels?: readonly string[];
  /** The cell that is now, [row, column]: drawn in --dot-now at full strength. */
  now?: readonly [number, number];
  /** "LESS ● ● ● ● MORE" under the map. */
  legend?: boolean;
  /** The distance between dot centres, in px. */
  pitch?: number;
};

export const DotHeatmap = memo(function DotHeatmap({ values, label, rowLabels, colLabels, now, legend, pitch = 8 }: DotHeatmapProps) {
  const levels = heatLevels(values);
  const cols = levels.reduce((n, row) => Math.max(n, row.length), 0);
  const r = pitch * .36;
  let index = 0;
  return (
    <figure className="dheat" role="img" aria-label={label} style={{ '--pitch': `${pitch}px` } as CSSProperties}>
      {colLabels && <div className="dheat-cols mlabel">{colLabels.map((l, i) => <span key={i}>{l}</span>)}</div>}
      {rowLabels && <div className="dheat-rows mlabel">{rowLabels.map((l, i) => <span key={i}>{l}</span>)}</div>}
      <svg className="dheat-plot" width={cols * pitch} height={levels.length * pitch} viewBox={`0 0 ${cols * pitch} ${levels.length * pitch}`}>
        {levels.flatMap((row, y) => row.map((level, x) => {
          const isNow = now !== undefined && now[0] === y && now[1] === x;
          const i = Math.min(index++, SWEEP_CAP);
          return <circle key={`${y}-${x}`} className={isNow ? 'dheat-dot is-now' : `dheat-dot l${level}`}
            cx={x * pitch + pitch / 2} cy={y * pitch + pitch / 2} r={level === 0 && !isNow ? r * .45 : r}
            style={{ '--i': i } as CSSProperties} />;
        }))}
      </svg>
      {legend && (
        <div className="dheat-legend mlabel">
          <span>Less</span>
          <svg width={4 * pitch} height={pitch} viewBox={`0 0 ${4 * pitch} ${pitch}`} aria-hidden="true">
            {[1, 2, 3, 4].map((level, i) => <circle key={level} className={`l${level}`} cx={i * pitch + pitch / 2} cy={pitch / 2} r={r} />)}
          </svg>
          <span>More</span>
        </div>
      )}
    </figure>
  );
});
