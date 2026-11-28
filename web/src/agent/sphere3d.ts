// The depth cues of the canvas agent's pixel globe (idleGlobe.ts: the bottom-left button's, and every
// other globe, scaled), so it reads as a turning ball and not a patterned disc. The pixels stay a flat grid
// on the screen, as on an LED panel; what each pixel shows is worked out on a sphere:
// - seen in perspective from a few radii away, so a little less than half the ball shows (the far
//   side never does) and the surface packs toward the rim;
// - lit from the upper left, with a soft terminator into a dim night side;
// - its dots dimmer and smaller toward the rim, and squashed along the radius there (foreshortening);
// - turning about an axis that leans toward the viewer, so the land sweeps in curves;
// - a faint atmosphere of dots just outside the rim on the lit side.
// - a thin ring like Saturn's in the equator's plane, so it leans with the axis: its near half
//   crosses in front of the ball, its far half is hidden where the ball covers it, and it fades with depth.
// Pure numbers only (sphere3d.test.ts).

export type Vec3 = [number, number, number];

/** The camera's distance from the centre, in radii. */
export const CAMERA = 3.6;
/** The axis's lean toward the viewer (radians). */
export const TILT = 0.3;
/** Toward the light, in view space (x right, y up, z toward the viewer): upper left and to the side, so the terminator crosses the face. */
export const LIGHT: Vec3 = (() => { const l = [-0.66, 0.5, 0.4]; const m = Math.hypot(...l); return l.map((c) => c / m) as Vec3; })();
/** How bright the night side stays, so the ball keeps its shape there. */
const AMBIENT = 0.12;
/** The atmosphere's reach beyond the rim, as a share of the radius. */
export const AIR = 0.09;

const TAN = 1 / Math.sqrt(CAMERA * CAMERA - 1);
const smooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

/** The ball's surface seen at (sx, sy) on the screen, each -1 to 1 with the rim at 1 (y up): its
    normal in view space, and `mu`, how squarely it faces the camera (1 in the middle, 0 at the
    rim). Null off the ball. */
export function project(sx: number, sy: number): { n: Vec3; mu: number } | null {
  const dx = sx * TAN, dy = sy * TAN;
  const len = Math.hypot(dx, dy, 1);
  const d: Vec3 = [dx / len, dy / len, -1 / len];
  const b = CAMERA * d[2];
  const disc = b * b - (CAMERA * CAMERA - 1);
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  const n: Vec3 = [t * d[0], t * d[1], CAMERA + t * d[2]];
  const m = Math.hypot(...n);
  n[0] /= m; n[1] /= m; n[2] /= m;
  const mu = Math.max(0, -(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
  return { n, mu };
}

/** How bright the surface is, 0 to 1: the light with a soft terminator, then dimmer toward the rim. */
export function shade({ n, mu }: { n: Vec3; mu: number }): number {
  const facing = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
  const lit = AMBIENT + (1 - AMBIENT) * smooth((facing + 0.3) / 1.05);
  return lit * (0.38 + 0.62 * Math.sqrt(mu));
}

/** A dot's width and height as shares of a full one: smaller toward the rim, and squashed along
    the radius there, as a square on a ball would be. */
export function dotShape(sx: number, sy: number, { mu }: { mu: number }): { w: number; h: number } {
  const size = 0.5 + 0.5 * Math.sqrt(mu);
  const r = Math.hypot(sx, sy);
  if (r < 1e-6) return { w: size, h: size };
  const squash = 0.5 * (1 - mu);
  const ux = sx / r, uy = sy / r;
  return { w: size * (1 - squash * ux * ux), h: size * (1 - squash * uy * uy) };
}

/** The point under a normal in the ball's own frame: the lean undone, then the turn by `angle`. */
export function bodyPoint(n: readonly number[], angle: number, tilt = TILT): Vec3 {
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const y1 = n[1]! * ct + n[2]! * st;
  const z1 = -n[1]! * st + n[2]! * ct;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  return [n[0]! * ca - z1 * sa, y1, n[0]! * sa + z1 * ca];
}

/** The atmosphere at (sx, sy) just outside the rim, 0 to about 0.3: fading out over AIR, and
    mostly on the lit side. 0 on the ball and beyond the air. */
export function atmosphere(sx: number, sy: number): number {
  const r = Math.hypot(sx, sy);
  if (r <= 1 || r >= 1 + AIR) return 0;
  const out = 1 - (r - 1) / AIR;
  const side = (sx * LIGHT[0] + sy * LIGHT[1]) / (r * Math.hypot(LIGHT[0], LIGHT[1]));
  return 0.3 * out * out * (0.25 + 0.75 * Math.max(0, side));
}

// ---- the ring (Saturn's) ----

/** The ring's lines, in radii of the ball: drawn as fine dotted lines, not a band, so it stays
    thin at any size. Larger globes get both (a gap between, as Saturn's has); small ones the one
    between them. */
export const RING_INNER = 1.45;
export const RING_OUTER = 1.62;
export const RING_MIDDLE = (RING_INNER + RING_OUTER) / 2;

export interface RingPoint {
  /** Where it shows on the screen (the ball's rim at 1, y up). */
  sx: number;
  sy: number;
  /** On the half toward the viewer, which crosses in front of the ball. */
  near: boolean;
  /** Behind the ball, which covers it. */
  hidden: boolean;
  /** 0 to 1: brighter toward the viewer and on the lit side, so it fades with depth. */
  light: number;
}

/**
 * The point at `theta` round a ring of `radius` (in radii of the ball) in the ball's equator, so it
 * leans with the axis (TILT) and is seen nearly edge-on: its near half (theta 0 to π) passes below
 * the middle and in front of the ball, its far half above and behind it.
 */
export function ringPoint(theta: number, radius: number, tilt = TILT): RingPoint {
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const qx = radius * Math.cos(theta), qz = radius * Math.sin(theta);
  // From the ball's own frame (the equator at y = 0) back to the view: bodyPoint's lean, undone.
  const p: Vec3 = [qx, -qz * st, qz * ct];
  const toward = CAMERA - p[2];
  const sx = p[0] / (toward * TAN), sy = p[1] / (toward * TAN);
  // Behind the ball when the line from the camera meets the ball first.
  const len = Math.hypot(p[0], p[1], p[2] - CAMERA);
  const dz = (p[2] - CAMERA) / len;
  const b = CAMERA * dz;
  const disc = b * b - (CAMERA * CAMERA - 1);
  const hidden = disc >= 0 && -b - Math.sqrt(disc) < len;
  const depth = 0.5 + 0.5 * (p[2] / radius);
  const side = Math.max(0, (p[0] * LIGHT[0] + p[1] * LIGHT[1] + p[2] * LIGHT[2]) / radius);
  return { sx, sy, near: p[2] > 0, hidden, light: Math.min(1, (0.3 + 0.7 * depth) * (0.55 + 0.45 * side)) };
}

/** How far out on the screen anything is drawn (the rim at 1): the ring's outer line, which
    perspective spreads a little wider toward the viewer, with a little room. */
export const RING_REACH = (() => {
  let most = 0;
  for (let i = 0; i < 720; i++) { const p = ringPoint((i / 720) * Math.PI * 2, RING_OUTER); most = Math.max(most, Math.hypot(p.sx, p.sy)); }
  return most + 0.06;
})();
