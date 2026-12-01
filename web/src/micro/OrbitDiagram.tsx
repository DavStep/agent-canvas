// An orbit diagram, as a data sheet draws one: concentric dotted rings round a soft centre dot,
// bodies as dots on their rings, each led out by a thin line (out along its radius, then across)
// to a small mono label beside the rings. Static: its bodies switch on once, in order, as it
// arrives (motion.css). See docs/motion.md, "Micrographics".
import { memo, type CSSProperties } from 'react';

export type OrbitBody = {
  label: string;
  /** 1 is the innermost ring, `rings` the outermost. */
  ring: number;
  /** Degrees clockwise from 12 o'clock. */
  angle: number;
  /** A CSS colour variable's name (`--live`) for a body that says a state or an identity; else neutral. */
  tone?: string;
};

export type OrbitDiagramProps = {
  /** The drawing's side in px; the rings take the middle 60%, the labels the room beside them. */
  size: number;
  rings: number;
  bodies: readonly OrbitBody[];
  /** The centre's colour variable; --dot-now when left out. */
  center?: string;
  /** What the diagram shows; the aria-label lists the bodies after it. */
  label?: string;
};

const round = (n: number) => Math.round(n * 100) / 100;
const colour = (tone: string) => (tone.startsWith('--') ? `var(${tone})` : tone);
/** The gap between a ring's dots, in px. */
const DOT_GAP = 5;

export const OrbitDiagram = memo(function OrbitDiagram({ size, rings, bodies, center, label }: OrbitDiagramProps) {
  const c = size / 2;
  const outer = size * .3;
  const n = Math.max(1, Math.round(rings));
  const radius = (ring: number) => (outer * Math.min(n, Math.max(1, Math.round(ring)))) / n;
  const core = Math.max(3, outer * .08);
  const names = bodies.map(b => b.label).join(', ');
  return (
    <svg className="morbit" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={label ? (names ? `${label}: ${names}` : label) : names}>
      {Array.from({ length: n }, (_, i) => {
        const r = (outer * (i + 1)) / n;
        // pathLength makes the dash pattern whole dots, evenly spaced, with no crowding at the seam.
        return <circle key={i} className={i === n - 1 ? 'morbit-ring is-outer' : 'morbit-ring'} cx={c} cy={c} r={round(r)}
          pathLength={Math.max(8, Math.round((2 * Math.PI * r) / DOT_GAP))} strokeDasharray="0 1" />;
      })}
      <g className="morbit-centre" style={center ? { '--tone': colour(center) } as CSSProperties : undefined}>
        <circle className="morbit-halo" cx={c} cy={c} r={round(core * 2.4)} />
        <circle className="morbit-core" cx={c} cy={c} r={round(core)} />
      </g>
      {bodies.map((b, i) => {
        const a = (b.angle * Math.PI) / 180;
        const sin = Math.sin(a), cos = Math.cos(a);
        const r = radius(b.ring);
        const side = sin < -1e-9 ? -1 : 1;
        const px = c + r * sin, py = c - r * cos;
        const qx = c + (outer + 8) * sin, qy = c - (outer + 8) * cos;
        const ex = side > 0 ? Math.max(qx + 6, c + outer + 18) : Math.min(qx - 6, c - outer - 18);
        return (
          <g key={i} className="morbit-body" style={{ '--i': i, ...(b.tone ? { '--tone': colour(b.tone) } : {}) } as CSSProperties}>
            <path className="morbit-leader" d={`M${round(px)} ${round(py)}L${round(qx)} ${round(qy)}H${round(ex)}`} />
            <circle className="morbit-dot" cx={round(px)} cy={round(py)} r={3} />
            <text className="mlabel morbit-label" x={round(ex + side * 4)} y={round(qy)} textAnchor={side > 0 ? 'start' : 'end'} dominantBaseline="central">{b.label}</text>
          </g>
        );
      })}
    </svg>
  );
});
