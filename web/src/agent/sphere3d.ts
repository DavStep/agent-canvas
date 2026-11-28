// The depth cues the canvas agent's pixel globes share (idleGlobe.ts on the canvas, voice/camoDisc.ts
// in a call), so they read as a turning ball and not a patterned disc. The pixels stay a flat grid
// on the screen, as on an LED panel; what each pixel shows is worked out on a sphere:
// - seen in perspective from a few radii away, so a little less than half the ball shows (the far
//   side never does) and the surface packs toward the rim;
// - lit from the upper left, with a soft terminator into a dim night side;
// - its dots dimmer and smaller toward the rim, and squashed along the radius there (foreshortening);
// - turning about an axis that leans toward the viewer, so the land sweeps in curves;
// - a faint atmosphere of dots just outside the rim on the lit side.
// Pure numbers only (sphere3d.test.ts).

export type Vec3 = [number, number, number];

/** The camera's distance from the centre, in radii. */
export const CAMERA = 3.6;
/** The axis's lean toward the viewer (radians). */
export const TILT = 0.38;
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
