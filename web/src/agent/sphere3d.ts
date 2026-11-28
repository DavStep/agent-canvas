// The depth cues of the canvas agent's pixel globe (idleGlobe.ts: the bottom-left button's, and every
// other globe, scaled), so it reads as a turning ball and not a patterned disc. The pixels stay a flat grid
// on the screen, as on an LED panel; what each pixel shows is worked out on a sphere:
// - seen in perspective from a few radii away, so a little less than half the ball shows (the far
//   side never does) and the surface packs toward the rim;
// - lit from the upper left, with a soft terminator into a dim night side;
// - its dots dimmer and smaller toward the rim, and squashed along the radius there (foreshortening);
// - turning about an axis that leans toward the viewer and, on the screen, to the upper left
//   (ROLL), so the land sweeps in curves;
// - a faint atmosphere of dots just outside the rim on the lit side;
// - rings like Saturn's in the equator's plane, so they lean with the axis: seen from a little
//   above (TILT) as an open ellipse rising from lower left to upper right, a few bands with a
//   Cassini gap; the near half crosses in front of the ball, the far half is hidden where the
//   ball covers it, brighter toward the viewer and the light; the ring's shadow falls across the
//   ball, and the ball's across the ring.
// Pure numbers only (sphere3d.test.ts).

export type Vec3 = [number, number, number];

/** The camera's distance from the centre, in radii. */
export const CAMERA = 3.6;
/** The axis's lean toward the viewer (radians): how far above the ring's plane the viewer is, so
    the ring shows as an open ellipse, not a sliver. */
export const TILT = 0.42;
/** The whole planet's turn on the screen (radians, counter-clockwise): its axis leans to the upper
    left, toward the light, and the ring rises from lower left to upper right. */
export const ROLL = 0.44;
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

/** `v` turned by `a` about the view's axis (counter-clockwise on the screen). */
const rollZ = (v: readonly number[], a: number): Vec3 => {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0]! * c - v[1]! * s, v[0]! * s + v[1]! * c, v[2]!];
};

/** The point under a normal in the ball's own frame: the roll and the lean undone, then the turn by `angle`. */
export function bodyPoint(normal: readonly number[], angle: number, tilt = TILT, roll = ROLL): Vec3 {
  const n = rollZ(normal, -roll);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const y1 = n[1]! * ct + n[2]! * st;
  const z1 = -n[1]! * st + n[2]! * ct;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  return [n[0] * ca - z1 * sa, y1, n[0] * sa + z1 * ca];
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

// ---- the rings (Saturn's) ----

/** A band of the rings, in radii of the ball: how dense (its dots' ink, 0 to 1) and how much
    light it stops (its shadow on the ball). */
export interface RingBand { inner: number; outer: number; ink: number; opacity: number }
/** The rings as Saturn's go: a faint inner band (C), the bright broad one (B), the Cassini gap,
    and the outer one (A). The innermost stands well clear of the ball (RING_CLEARANCE), so a dark
    gap shows between the ball's rim and the rings: they read as their own body, not painted on. */
export const RING_BANDS: readonly RingBand[] = [
  { inner: 1.42, outer: 1.52, ink: 0.45, opacity: 0.25 },
  { inner: 1.56, outer: 1.8, ink: 1, opacity: 0.8 },
  { inner: 1.92, outer: 2.08, ink: 0.72, opacity: 0.55 },
];
/** For a small globe: the bright band and the outer one, a wider gap between, so both read. */
export const SMALL_RING_BANDS: readonly RingBand[] = [
  { inner: 1.5, outer: 1.76, ink: 1, opacity: 0.8 },
  { inner: 1.9, outer: 2.08, ink: 0.75, opacity: 0.55 },
];
/** The dark gap between the ball's rim and the rings' inner edge, in radii of the ball. */
export const RING_CLEARANCE = Math.min(RING_BANDS[0]!.inner, SMALL_RING_BANDS[0]!.inner) - 1;
export const RING_OUTER = RING_BANDS[RING_BANDS.length - 1]!.outer;

/** The band at `r` radii, or null in a gap or beyond. */
export const bandAt = (r: number, bands: readonly RingBand[] = RING_BANDS): RingBand | null => bands.find((b) => r >= b.inner && r <= b.outer) ?? null;

/** The rings are seen from further off than the ball (nearly straight on): from the ball's own
    camera, a ring twice its size would bulge toward the viewer into an egg. Both put the ball's
    rim at 1 on the screen, so what covers what still agrees. */
const RING_CAMERA = 9;
const RING_TAN = 1 / Math.sqrt(RING_CAMERA * RING_CAMERA - 1);

/** How far round the axis a view-space direction is, in the frame the rings are drawn in (the
    roll and the lean undone, the ball's turn not applied), radians. The ball's surface turns
    toward smaller angles here (bodyPoint), the rings' particles toward larger (idleGlobe.ts). */
export function frameTheta(v: readonly number[], tilt = TILT, roll = ROLL): number {
  const q = rollZ(v, -roll);
  return Math.atan2(-q[1] * Math.sin(tilt) + q[2] * Math.cos(tilt), q[0]);
}

/** The rings' plane's normal (the axis) in view space. */
const ringAxis = (tilt: number, roll: number): Vec3 => rollZ([0, Math.cos(tilt), Math.sin(tilt)], roll);

/** Whether the light, from `p` (view space, radii), is blocked by the ball. */
export function inBallShadow(p: Vec3): boolean {
  const b = p[0] * LIGHT[0] + p[1] * LIGHT[1] + p[2] * LIGHT[2];
  const c = p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - 1;
  const disc = b * b - c;
  return disc > 0 && -b + Math.sqrt(disc) > 0 && -b - Math.sqrt(disc) > 0;
}

export interface RingSight {
  /** Where in the rings' plane, in radii of the ball. */
  r: number;
  /** How far round, in the ball's own frame (radians): what turns as the rings' particles orbit. */
  theta: number;
  /** On the half toward the viewer, which crosses in front of the ball. */
  near: boolean;
  /** Behind the ball, which covers it. */
  hidden: boolean;
  /** 0 to 1: brighter toward the viewer and on the lit side (and dim in the ball's shadow), so it
      fades with depth. */
  light: number;
}

function sight(p: Vec3, t: number, d: Vec3, tilt: number, roll: number): RingSight {
  // Behind the ball when the line from the camera meets the ball first.
  const b = RING_CAMERA * d[2];
  const disc = b * b - (RING_CAMERA * RING_CAMERA - 1);
  const hidden = disc >= 0 && -b - Math.sqrt(disc) < t;
  const r = Math.hypot(...p);
  const theta = frameTheta(p, tilt, roll);
  const depth = 0.5 + 0.5 * (p[2] / r);
  const side = Math.max(0, (p[0] * LIGHT[0] + p[1] * LIGHT[1] + p[2] * LIGHT[2]) / r);
  const light = Math.min(1, (0.22 + 0.78 * depth) * (0.45 + 0.55 * side)) * (inBallShadow(p) ? 0.25 : 1);
  return { r, theta, near: p[2] > 0, hidden, light };
}

/** The rings' plane seen at (sx, sy) on the screen (the ball's rim at 1, y up), or null where the
    line of sight misses it (as it does nearly edge-on). The caller decides which band, if any. */
export function ringAt(sx: number, sy: number, tilt = TILT, roll = ROLL): RingSight | null {
  const dx = sx * RING_TAN, dy = sy * RING_TAN;
  const len = Math.hypot(dx, dy, 1);
  const d: Vec3 = [dx / len, dy / len, -1 / len];
  const a = ringAxis(tilt, roll);
  const along = a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
  if (Math.abs(along) < 1e-6) return null;
  const t = -(a[2] * RING_CAMERA) / along;
  if (t <= 0) return null;
  return sight([t * d[0], t * d[1], RING_CAMERA + t * d[2]], t, d, tilt, roll);
}

/** The point at `theta` round a ring of `radius` (in radii of the ball), where it shows on the
    screen (the rim at 1, y up), and how it is seen. */
export function ringPoint(theta: number, radius: number, tilt = TILT, roll = ROLL): RingSight & { sx: number; sy: number } {
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const qx = radius * Math.cos(theta), qz = radius * Math.sin(theta);
  // From the ball's own frame (the equator at y = 0) back to the view: the lean, then the roll.
  const p = rollZ([qx, -qz * st, qz * ct], roll);
  const toward = RING_CAMERA - p[2];
  const len = Math.hypot(p[0], p[1], p[2] - RING_CAMERA);
  const d: Vec3 = [p[0] / len, p[1] / len, (p[2] - RING_CAMERA) / len];
  return { ...sight(p, len, d, tilt, roll), sx: p[0] / (toward * RING_TAN), sy: p[1] / (toward * RING_TAN) };
}

/** The light the rings' shadow is cast by: the ball's light brought down to just past the rings'
    plane (from the left), so the shadow lies across the face in a band beside the rings, as in the
    classic pictures of Saturn, rather than on the side turned away. */
export const SHADOW_LIGHT: Vec3 = (() => {
  const a = ringAxis(TILT, ROLL);
  const k = a[0] * LIGHT[0] + a[1] * LIGHT[1] + a[2] * LIGHT[2] + 0.09;
  const l = [LIGHT[0] - k * a[0], LIGHT[1] - k * a[1], LIGHT[2] - k * a[2]];
  const m = Math.hypot(...l);
  return l.map((c) => c / m) as Vec3;
})();

/** How much light reaches the ball's surface at `n` (view space) past the rings: 1 in the clear,
    less (faintly) where a band stands between it and SHADOW_LIGHT. */
export function ringShadow(n: readonly number[], bands: readonly RingBand[] = RING_BANDS, tilt = TILT, roll = ROLL, light: readonly number[] = SHADOW_LIGHT): number {
  const a = ringAxis(tilt, roll);
  const toLight = a[0] * light[0]! + a[1] * light[1]! + a[2] * light[2]!;
  if (Math.abs(toLight) < 1e-6) return 1;
  const t = -(a[0] * n[0]! + a[1] * n[1]! + a[2] * n[2]!) / toLight;
  if (t <= 0) return 1;
  const band = bandAt(Math.hypot(n[0]! + t * light[0]!, n[1]! + t * light[1]!, n[2]! + t * light[2]!), bands);
  return band ? 1 - 0.8 * band.opacity : 1;
}

/** How far out on the screen anything is drawn (the rim at 1), across and up: the outer band,
    which perspective spreads a little wider toward the viewer, with a little room. */
export const RING_REACH = (() => {
  let x = 0, y = 0;
  for (let i = 0; i < 720; i++) { const p = ringPoint((i / 720) * Math.PI * 2, RING_OUTER); x = Math.max(x, Math.abs(p.sx)); y = Math.max(y, Math.abs(p.sy)); }
  return { x: x + 0.06, y: Math.max(1, y) + 0.06 };
})();
