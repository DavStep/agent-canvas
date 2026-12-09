// The canvas agent's idle globe: a small planet drawn as a matrix of square pixels, white and greys
// on the button's dark face. The pixels hold still in a grid on the screen, as on an LED panel, and
// the planet turns behind them: each pixel shows the land or sea that is under it now, seen in
// perspective, lit from the upper left with a soft terminator, dimmer and smaller toward the rim,
// with a faint atmosphere on the lit rim, and the far side never drawn (sphere3d.ts). So the
// continents travel across a ball while every square stays on whole device pixels, crisp at any
// size: the button's 64 px globe has about 32 pixels across, the Needs-you strip's 28 px about 14.
//
// One 2D canvas, 12 frames a second at rest, up to 30 at work, and only while it can be seen: it stops when the window
// is hidden, when it is scrolled or clipped out of view, while the reader is unreachable
// (`.app.is-stale`), and while a call's letter globe covers it. With reduced motion it draws one
// still frame. Its ink is `--orb-ink` and its pace `--t-globe-turn` / `--t-globe-working`
// (theme.css); at work it turns faster and its brightness breathes. See docs/motion.md.

import { atmosphere, AIR, bandAt, bodyPoint, dotShape, LIGHT, project, RING_BANDS, RING_REACH, ringAt, ringPoint, ringShadow, shade, SMALL_RING_BANDS, TILT as SPHERE_TILT, type RingBand, type RingSight, type Vec3 } from './sphere3d.ts';

const TAU = Math.PI * 2;

// ---- pure math (idleGlobe.test.ts) ----

/** The pixel grid for a canvas `device` pixels across at `ratio` device pixels to the CSS pixel:
    how many cells, their pitch, the square drawn in each (all whole device pixels) and the margin
    that centres the grid. About one cell per two CSS pixels, never fewer than 9 across or more
    than 36: a larger globe gets more pixels, not larger ones. */
export const MAX_GLOBE_CELLS = 36;
export function globeCells(device: number, ratio = 1): { cells: number; pitch: number; dot: number; offset: number } {
  const want = Math.max(9, Math.min(MAX_GLOBE_CELLS, Math.round(device / Math.max(1, ratio) / 2)));
  const pitch = Math.max(2, Math.floor(device / want));
  const cells = Math.floor(device / pitch);
  const dot = Math.max(1, pitch - Math.max(1, Math.round(pitch / 4)));
  return { cells, pitch, dot, offset: Math.floor((device - cells * pitch) / 2) };
}

/** How far the planet turns each second for one full turn in `seconds`. */
export const turnRate = (seconds: number): number => (seconds > 0 ? TAU / seconds : 0);

/** A CSS time ("20s", "800ms") in seconds, or `fallback` when it is not one. */
export function cssSeconds(value: string, fallback: number): number {
  const m = /^\s*(-?[\d.]+)\s*(ms|s)\s*$/.exec(value);
  if (!m) return fallback;
  const n = Number(m[1]) / (m[2] === 'ms' ? 1000 : 1);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Whether a frame is due at `now` (ms) when the last was drawn at `last`, at most `fps` a second.
    A little slack keeps a 60 Hz display at an even 30. */
export const frameDue = (now: number, last: number, fps: number): boolean => now - last >= 1000 / fps - 4;

/** The axis leans toward the viewer, so the poles show and the land sweeps in a curve. */
export const TILT = SPHERE_TILT;

/**
 * The point of the planet seen at (x, y) on its face (each from -1 to 1, y up), turned by `angle`:
 * `z` is how squarely it faces the viewer (1 in the middle, 0 at the rim), `p` the point in the
 * planet's own frame. Null off the disc, which is also the whole far side.
 */
export function sphereAt(x: number, y: number, angle: number, tilt = TILT): { z: number; p: [number, number, number]; shade: number; n: Vec3 } | null {
  if (x * x + y * y >= 1) return null;
  const hit = project(x, y);
  if (!hit) return null;
  return { z: hit.mu, p: bodyPoint(hit.n, angle, tilt), shade: shade(hit), n: hit.n };
}

/** A cell's own steady random number, 0 to 1 (also the Dock planet's, electron/planetIcon.ts). */
export function lattice(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * (3 - 2 * t);

/** Smooth value noise in 3D, from 0 to 1. */
export function valueNoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const at = (dx: number, dy: number, dz: number) => lattice(xi + dx, yi + dy, zi + dz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v),
    lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v),
    w,
  );
}

/** How much the point `p` on the unit sphere is land: 0 open sea, 1 inland. Noise sampled on the
    sphere itself, so it has no seam and no pinch at the poles. */
export function landAt(p: readonly [number, number, number]): number {
  let sum = 0, amp = 1, norm = 0, f = 1.35;
  for (let o = 0; o < 3; o++) {
    sum += amp * valueNoise(p[0] * f + 11.3, p[1] * f + 4.1, p[2] * f - 7.7);
    norm += amp; amp *= 0.5; f *= 2.1;
  }
  const n = sum / norm;
  const t = Math.max(0, Math.min(1, (n - 0.47) / 0.08));
  return fade(t);
}

/** The 4 × 4 ordered pattern's offsets, -0.5 to 0.5 (also the Dock planet's). */
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((b) => (b + 0.5) / 16 - 0.5);
/** Grey steps a pixel can take; between two, the cell's place in a 4 × 4 ordered pattern decides. */
export const LEVELS = 6;
/** The planet's radius, as a share of half the canvas: the atmosphere just fits outside it. */
export const RADIUS = 1 / (1 + AIR);

/** How bright the rings' dots are at most (`gain` brightens them, with the voice in a call), and
    their size: finer than the ball's, so they read as particles of their own. They are drawn in
    their own ink, `--orb-ring-ink` (a touch cooler than the ball's, theme.css), which agent.css
    hands over as the canvas's text-decoration-color, resolved. */
const RING_INK = 1.7;
const RING_DOT = 0.6;

export interface PixelLevel {
  /** One of the LEVELS grey steps; 0 is not drawn. */
  level: number;
  /** The square's share of a whole one: smaller toward the rim, and in the ring. */
  size: number;
  /** A dot of the faint atmosphere just outside the rim. */
  air: boolean;
  /** A dot of the ring. */
  ring: boolean;
}
const NOTHING: PixelLevel = { level: 0, size: 0, air: false, ring: false };

/** The rings in a cell (ringCells): how much of the cell a band covers, which band, where round
    and how far out, on which half, and how lit. The far half is never in a cell the ball covers. */
export interface RingCell { near: boolean; light: number; theta: number; r: number; cover: number; band: RingBand }

/** The rings orbit as their own body: against the ball's turn, and faster. Their bright band's
    particles go round RING_SPEED times as fast as the ball turns (at rest or at work), the inner
    ones a little faster and the outer slower (Kepler's way, softened, so every band stays 2 to 3
    times the ball's pace). */
export const RING_SPEED = 2.5;
const RING_ORBIT_AT = 1.68;
const KEPLER = 0.75;
/** The share of a band's particles that are bright specks (they travel with the orbit, so the
    motion shows), and how quickly they twinkle. */
const SPECK_SHARE = 0.06;
const SPECKS_ROUND = 48;
const TWINKLE_RATE = 2.2;

/**
 * How far round the particles at `r` have gone (radians, counted the way the rings' angle grows,
 * which is against the ball's turn: sphere3d.frameTheta) once the ball has turned `turn` radians.
 */
export const orbitAngle = (r: number, turn: number): number => RING_SPEED * Math.pow(RING_ORBIT_AT / r, KEPLER) * turn;

const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

/**
 * How bright the rings are in a cell once the ball has turned `turn` radians, 0 to about 1.6: its
 * band's ink, lit and faded with depth, in clumps that orbit with the particles, fine ringlets,
 * and bright specks riding the orbit, twinkling a little (`seed`: the cell's own, 0 to 1). With
 * reduced motion `turn` holds still, and so does all of it. `specks` false: none (a crisp mark).
 */
export function ringValue(cell: RingCell, turn: number, seed: number, gain = 1, specks = true): number {
  const phase = cell.theta - orbitAngle(cell.r, turn);
  const s = cell.band.inner * 7.3;
  const clump = 0.65 + 0.35 * (0.5 * Math.sin(3 * phase + s) + 0.3 * Math.sin(7 * phase + 2.1 * s) + 0.2 * Math.sin(13 * phase + 0.7 * s));
  const ringlet = 0.86 + 0.14 * Math.sin(cell.r * 53);
  // A speck belongs to a slot of the orbit (and a lane across the band), so it moves with it.
  const slot = Math.floor((wrap(phase) / TAU) * SPECKS_ROUND);
  const speck = specks && lattice(slot, Math.floor(cell.r * 14), 11) < SPECK_SHARE ? 0.75 + 0.25 * Math.sin(turn * TWINKLE_RATE + seed * 977) : 0;
  return cell.cover * cell.band.ink * cell.light * clump * ringlet * RING_INK * gain * (1 + 1.1 * speck);
}

/**
 * What the pixel at (x, y) shows, each -1 to 1 across the planet's own box (y up), turned by `angle`:
 * the rings' dot where a band crosses the cell (`ring`: the cell and its brightness now, from
 * ringValue; the near half over the ball, the far half only where the ball does not cover it),
 * the ball (lit, dimmer and smaller toward the rim, darker in the rings' shadow and behind the
 * rings' near half), or the atmosphere (`air`: left out on small globes, where it reads as stray
 * pixels). `dither`: the cell's place in the ordered pattern. `bands`: the rings', for their shadow.
 */
export function pointLevel(x: number, y: number, angle: number, gain: number, dither: number, ring: { cell: RingCell; value: number } | null = null, air = true, bands: readonly RingBand[] | null = null): PixelLevel {
  // The ball stops a little short of its box, leaving room for the atmosphere.
  const sx = x / RADIUS, sy = y / RADIUS;
  const ringDot = (): PixelLevel | null => {
    const level = Math.min(LEVELS, Math.round(ring!.value * LEVELS + dither * 0.5));
    return level > 0 ? { level, size: RING_DOT, air: false, ring: true } : null;
  };
  // In front of the ball the near half has a crisp edge: a cell is the ring's or the ball's, by
  // which covers most of it.
  const onBall = sx * sx + sy * sy < 1;
  const inFront = ring?.cell.near === true && (!onBall || ring.cell.cover >= 0.5);
  const front = inFront ? ringDot() : null;
  if (front) return front;
  const hit = sphereAt(sx, sy, angle);
  if (hit) {
    const land = landAt(hit.p);
    const surface = 0.16 + 0.84 * land;
    // Behind the near half the ball shows dimmed, as through the ring's thin stuff; in the rings'
    // shadow, darker.
    const veil = inFront ? 1 - 0.55 * ring!.cell.band.opacity : 1;
    const value = surface * hit.shade * 1.08 * gain * veil * (bands ? ringShadow(hit.n, bands) : 1);
    // A square cannot squash, so it shrinks to the foreshortened dot's area.
    const shape = dotShape(sx, sy, { mu: hit.z });
    return { level: Math.max(0, Math.min(LEVELS, Math.round(value * LEVELS + dither))), size: Math.sqrt(shape.w * shape.h), air: false, ring: false };
  }
  if (ring) return ringDot() ?? NOTHING;
  const glow = air ? atmosphere(sx, sy) : 0;
  if (glow <= 0) return NOTHING;
  return { level: Math.max(0, Math.min(2, Math.round(glow * LEVELS + dither))), size: 0.6, air: true, ring: false };
}

/** Planets at least this many cells across get all the rings' bands; smaller ones two, with a
    wider gap, so each still reads. */
export const FULL_RING_CELLS = 34;
export const bandsFor = (planetCells: number): readonly RingBand[] => (planetCells >= FULL_RING_CELLS ? RING_BANDS : SMALL_RING_BANDS);

/** Samples across a cell, each way, for how much of it a band covers. */
const RING_SAMPLES = 4;

/**
 * The rings on a grid (`cells` square, `pitch` and `offset` in device pixels, over a canvas
 * `device` pixels across, the planet's box `planet` pixels across, centred): for every cell, the
 * band most of it shows and how much (sampled RING_SAMPLES² times across it, so a band thinner than
 * a cell still shows, fainter), where round, and how it is seen. Keyed by row * cells + col.
 */
export function ringCells({ cells, pitch, offset, planet }: { cells: number; pitch: number; offset: number; planet: number }, device: number, bands: readonly RingBand[] = bandsFor(planet / pitch)): Map<number, RingCell> {
  const out = new Map<number, RingCell>();
  const scale = (planet / 2) * RADIUS;
  const reach = (bands[bands.length - 1]!.outer / RING_BANDS[RING_BANDS.length - 1]!.outer) * Math.max(RING_REACH.x, RING_REACH.y) * scale;
  const per = RING_SAMPLES * RING_SAMPLES;
  type Sample = { sight: RingSight; band: RingBand };
  for (let row = 0; row < cells; row++) {
    const cy = device / 2 - (offset + (row + 0.5) * pitch);
    if (Math.abs(cy) > reach + pitch) continue;
    for (let col = 0; col < cells; col++) {
      const cx = offset + (col + 0.5) * pitch - device / 2;
      if (Math.abs(cx) > reach + pitch) continue;
      let hits = 0;
      let best: Sample | null = null;
      for (let j = 0; j < RING_SAMPLES; j++) {
        for (let i = 0; i < RING_SAMPLES; i++) {
          const px = cx + ((i + 0.5) / RING_SAMPLES - 0.5) * pitch;
          const py = cy - ((j + 0.5) / RING_SAMPLES - 0.5) * pitch;
          const at = ringAt(px / scale, py / scale);
          if (!at || at.hidden) continue;
          const band = bandAt(at.r, bands);
          if (!band) continue;
          hits++;
          if (!best || (at.near && !best.sight.near)) best = { sight: at, band };
        }
      }
      if (!best) continue;
      const { sight, band } = best;
      out.set(row * cells + col, { near: sight.near, light: sight.light, theta: sight.theta, r: sight.r, cover: hits / per, band });
    }
  }
  return out;
}

/** How bright the cell (col, row) of a `cells`-wide grid over the planet's box is (no ring). */
export function cellLevel(col: number, row: number, cells: number, angle: number, gain = 1): PixelLevel {
  const x = ((col + 0.5) / cells) * 2 - 1;
  const y = 1 - ((row + 0.5) / cells) * 2;
  return pointLevel(x, y, angle, gain, BAYER[(row & 3) * 4 + (col & 3)]!, null, cells >= 20);
}

/** The selected backend's moon (the corner planet's only): a small ball in the gap between the
    ball's rim and the rings, in the rings' plane, drawn on the same LED grid as the planet. Its
    orbit, its radius and where it parks with reduced motion, in radii of the ball (radians). */
export const MOON_ORBIT = 1.25;
export const MOON_RADIUS = 0.16;
export const MOON_PARK = 1.2;
/** How much larger the moon shows at the front of its orbit than at the sides (smaller behind). */
const MOON_DEPTH = 0.15;

export interface MoonPlace { sx: number; sy: number; radius: number; near: boolean }
/** Where the moon is once `theta` round its orbit (growing the way the rings' particles go: right,
    then across the front of the ball, left, behind): its centre on the screen (the rim at 1, y up),
    its radius there, and whether it is on the near half, in front of the ball. */
export function moonAt(theta: number): MoonPlace {
  const p = ringPoint(theta, MOON_ORBIT);
  return { sx: p.sx, sy: p.sy, radius: MOON_RADIUS * (1 + MOON_DEPTH * Math.sin(theta)), near: p.near };
}

/**
 * The moon's pixel in the cell centred at (x, y), `half` wide each way (all on the screen, the rim
 * at 1, y up): lit from the planet's light, its night side kept faintly, the square shrunk by how
 * much of the cell the moon covers (sampled 4 × 4) so the small disc reads round, and on the far
 * half only what the ball leaves uncovered. Null when nothing shows. `dither`: as the ball's.
 */
export function moonLevel(x: number, y: number, half: number, moon: MoonPlace, dither: number): { level: number; size: number } | null {
  let hits = 0;
  for (let j = 0; j < RING_SAMPLES; j++) {
    for (let i = 0; i < RING_SAMPLES; i++) {
      const px = x + ((i + 0.5) / RING_SAMPLES - 0.5) * 2 * half;
      const py = y - ((j + 0.5) / RING_SAMPLES - 0.5) * 2 * half;
      if (Math.hypot(px - moon.sx, py - moon.sy) >= moon.radius) continue;
      if (!moon.near && px * px + py * py < 1) continue;
      hits++;
    }
  }
  const cover = hits / (RING_SAMPLES * RING_SAMPLES);
  if (cover < 0.2) return null;
  const u = (x - moon.sx) / moon.radius, v = (y - moon.sy) / moon.radius;
  const d = Math.min(0.97, Math.hypot(u, v));
  const k = d > 0 ? d / Math.hypot(u, v) : 0;
  const n = [u * k, v * k, Math.sqrt(1 - d * d)];
  const lit = Math.max(0, n[0]! * LIGHT[0] + n[1]! * LIGHT[1] + n[2]! * LIGHT[2]);
  const value = 0.3 + 0.85 * lit;
  const level = Math.max(1, Math.min(LEVELS, Math.round(value * LEVELS + dither)));
  return { level, size: Math.min(1, 0.45 + 0.6 * cover) };
}

/** The canvas with the ring is this many times the planet's box across (and as tall, kept square),
    centred on it: the ring reaches out past the ball on both sides. */
export const RING_SPAN = Math.ceil(Math.max(RING_REACH.x, RING_REACH.y) * RADIUS * 1.04 * 20) / 10;

/** The pixel grid for a ringed canvas `device` pixels across: the planet's own pitch and square
    (globeCells of its box, so it looks the same with or without the ring), as many cells as fit,
    centred. `planet`: the planet's box in device pixels. */
export function ringGrid(device: number, ratio = 1): { cells: number; pitch: number; dot: number; offset: number; planet: number } {
  const planet = device / RING_SPAN;
  const { pitch, dot } = globeCells(Math.round(planet), ratio);
  const cells = Math.floor(device / pitch);
  return { cells, pitch, dot, offset: Math.floor((device - cells * pitch) / 2), planet };
}

// ---- the canvas ----

export type IdleGlobeKind = 'idle' | 'working' | 'needs' | 'look' | 'done' | 'interrupted';

export interface IdleGlobeHandle {
  /** The agent's state: at work it turns faster and breathes. */
  setKind(kind: IdleGlobeKind): void;
  /** Covered (a call's globe is over it): it holds its last frame and stops drawing. */
  setPaused(paused: boolean): void;
  /** A voice's level, 0 to 1: the rings brighten gently with it (in a call). */
  setLevel(level: number): void;
  dispose(): void;
}

const IDLE_FPS = 12;
const ACTIVE_FPS = 30;
const ENERGY_MS = 420;
const BREATH_SECONDS = 2.4;
/** Where it starts: a coast in view rather than open sea. */
export const START_ANGLE = 0.9;

/**
 * Draws the turning globe on `canvas`, which CSS sizes (square). Returns a handle; dispose() stops
 * everything it started.
 */
/** `crisp`: a small mark (the app's in the top bar) drawn clean rather than textured, so at a glance
    it reads as a round ball in a dotted ellipse, not a scatter of greys: a finer grid, no ordered
    dithering and no twinkling specks; the ball's grey steps lifted so the disc is whole and its
    face light (crispBall); one band of the rings (the bright one), every dot of it whole and never fainter than
    CRISP_RING_MIN steps (its clumps still brighten as they orbit, so the motion shows). */
const CRISP_RING_MIN = 3;
const CRISP_BALL_MIN = 2;
/** A crisp mark's ball, its grey steps lifted (the darkest CRISP_BALL_MIN, each step up one more), so
    its face reads light at a glance while the land and the terminator still show as it turns. */
export const crispBall = (level: number): number => Math.min(LEVELS, CRISP_BALL_MIN + Math.round(level * 0.9));
const CRISP_BANDS: readonly RingBand[] = [SMALL_RING_BANDS[0]!];
/** A ring cell's brightness in a crisp mark: nothing where the band only grazes the cell. */
const crispRing = (cell: RingCell, value: number): number => (cell.cover >= 0.4 ? Math.max(value, CRISP_RING_MIN / LEVELS) : 0);
// Other views of the canvas agent sample its current pose.
const poses = new WeakMap<HTMLCanvasElement, { angle: number; gain: number; ringTurn: number }>();
export function mountIdleGlobe(canvas: HTMLCanvasElement, { kind: firstKind = 'idle' as IdleGlobeKind, ring = false, crisp = false, follow = null as HTMLCanvasElement | null, rings = null as HTMLCanvasElement | null } = {}): IdleGlobeHandle {
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = canvas.getContext('2d'); } catch { ctx = null; }
  const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let kind = firstKind;
  let angle = START_ANGLE;
  let energy = kind === 'working' ? 1 : 0;
  let breath = 0;
  let paused = false;
  let visible = true;
  let stale = false;
  let running = false;
  let frame = 0;
  let last = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;
  let drawnAt = -Infinity;
  let ink = '#f1f1f1';
  let ringInk = ink;
  let idleRate = turnRate(20);
  let workRate = turnRate(8);
  let device = 0;
  let ratio = 1;
  /** The voice's level as given, and as the ring shows it (eased, so it never flickers). */
  let level = 0;
  let shown = 0;
  let ringMap: { map: Map<number, RingCell>; list: { row: number; col: number; cell: RingCell; seed: number }[] } | null = null;
  /** How far the ball has turned since it was mounted (radians, never wrapped): the rings'
      particles orbit against it, faster (orbitAngle). Held still with reduced motion. */
  let ringTurn = 0;
  const ringContext = rings?.getContext('2d');
  type Blink = { start: number; key: number; x: number; y: number; side: number };
  const blinks: Blink[] = [];
  let accent = '', blinkTime = 0, lastBeat = -1;
  let blinkStep = .72, blinkDuration = 1.8;
  /** How far round its orbit the moon is (radians), and how fast it goes. It starts, and with
      reduced motion stays, on the near half, over the ball's lower face. */
  let moonTurn = MOON_PARK, moonRate = turnRate(16);
  let surface: { disc: Path2D; light: CanvasGradient } | null = null;

  const pose = { angle, gain: 1, ringTurn };
  poses.set(canvas, pose);

  const readStyle = () => {
    const css = getComputedStyle(canvas);
    accent = rings ? css.getPropertyValue('--backend-accent').trim() : '';
    blinkStep = cssSeconds(css.getPropertyValue('--t-globe-blink-step'), .72);
    blinkDuration = cssSeconds(css.getPropertyValue('--t-globe-blink'), 1.8);
    moonRate = turnRate(cssSeconds(css.getPropertyValue('--t-planet-moon'), 16));
    ink = css.color || ink;
    ringInk = css.textDecorationColor || ink;
    idleRate = turnRate(cssSeconds(css.getPropertyValue('--t-globe-turn'), 20));
    workRate = turnRate(cssSeconds(css.getPropertyValue('--t-globe-working'), 8));
  };
  const resize = () => {
    ratio = Math.min(3, Math.max(1, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
    const size = Math.round((canvas.clientWidth || 30) * ratio);
    if (size !== device) {
      device = size; canvas.width = size; canvas.height = size;
      if (rings) {
        rings.width = size;
        rings.height = size;
        if (ctx && size) {
          // The corner face owns its opaque surface and its fade. Keep the
          // spaces between LEDs shaded even where a rear moon passes under it.
          const centre = size / 2;
          const radius = centre / RING_SPAN * RADIUS;
          const disc = new Path2D();
          disc.arc(centre, centre, radius, 0, TAU);
          const light = ctx.createRadialGradient(centre - radius * .42, centre - radius * .45, 0, centre, centre, radius);
          light.addColorStop(0, '#535356');
          light.addColorStop(.65, '#353537');
          light.addColorStop(1, '#18181a');
          surface = { disc, light };
        }
      }
      ringMap = null;
      blinks.length = 0;
      lastBeat = -1;
    }
  };

  const draw = () => {
    if (!ctx || !device) return;
    // A crisp mark takes about one dot per 1.5 CSS pixels rather than 2: rounder at a small size.
    const pace = crisp ? ratio * 0.75 : ratio;
    const grid = ring ? ringGrid(device, pace) : { ...globeCells(device, pace), planet: device };
    const { cells, pitch, dot, offset } = grid;
    const source = follow && poses.get(follow);
    pose.angle = source?.angle ?? angle;
    pose.gain = source?.gain ?? (1 + energy * (0.1 + 0.12 * Math.sin(breath * TAU)));
    pose.ringTurn = source?.ringTurn ?? ringTurn;
    const ringGain = 1 + 0.7 * shown;
    const half = grid.planet / 2;
    const planetCells = grid.planet / pitch;
    const bands = ring ? (crisp ? CRISP_BANDS : bandsFor(planetCells)) : null;
    // Where the rings cross which cell only changes with the canvas's size; how bright, with time.
    if (ring && !ringMap) {
      const map = ringCells(grid, device, bands!);
      const list = [];
      for (const [key, cell] of map) {
        const row = Math.floor(key / cells), col = key % cells;
        list.push({ row, col, cell, seed: lattice(col, row, 7) });
      }
      ringMap = { map, list };
    }
    // The ball and its air fill a box this far out; beyond it there are only the rings.
    const reach = half * 1.12;
    const lo = Math.max(0, Math.floor((device / 2 - reach - offset) / pitch));
    const hi = Math.min(cells - 1, Math.ceil((device / 2 + reach - offset) / pitch));
    ctx.clearRect(0, 0, device, device);
    if (surface) {
      ctx.fillStyle = surface.light;
      ctx.fill(surface.disc);
    }
    ctx.fillStyle = ink;
    // One path per grey step: a handful of fills a frame, not one per pixel.
    const paths: Path2D[] = [];
    const ringPaths: Path2D[] = [];
    const beat = Math.floor(blinkTime / blinkStep);
    const pick = !!accent && !still?.matches && beat !== lastBeat;
    const slot = beat % 3;
    let best = -1;
    let nextBlink: Blink | undefined;
    const put = (row: number, col: number, level: number, size: number, isRing: boolean) => {
      // Whole device pixels: a square shrinks a pixel at a time toward the rim.
      const side = Math.max(1, Math.round(dot * size));
      const inset = Math.floor((pitch - side) / 2);
      const into = isRing ? ringPaths : paths;
      const x = offset + col * pitch + inset, y = offset + row * pitch + inset;
      (into[level] ??= new Path2D()).rect(x, y, side, side);
      // Once per beat, choose an existing lit square away from the rings. Keep
      // its exact raster footprint so the gaps between LEDs never change colour.
      if (pick && !isRing && level >= 2 && Math.hypot(x + side / 2 - device / 2, y + side / 2 - device / 2) < half * RADIUS - pitch) {
        const key = row * cells + col;
        const score = lattice(col, row, beat + 1);
        if (score > best && !ringMap?.map.has(key) && !blinks.some(b => b.key === key)) {
          best = score;
          nextBlink = { key, x, y, side, start: beat * blinkStep };
        }
      }
    };
    // The moon's cells this frame (the accent is the selected backend's, so only the corner planet
    // has one). On the near half it covers the ball's squares and sits behind the rings' near half;
    // on the far half the ball has already hidden what it covers, and it sits in front of the rings.
    const moon = accent ? moonAt(moonTurn) : null;
    const moonCells = new Map<number, { level: number; size: number }>();
    if (moon) {
      const scale = half * RADIUS;
      const span = Math.ceil((moon.radius * scale) / pitch) + 1;
      const mc = Math.floor((device / 2 + moon.sx * scale - offset) / pitch);
      const mr = Math.floor((device / 2 - moon.sy * scale - offset) / pitch);
      for (let row = Math.max(0, mr - span); row <= Math.min(cells - 1, mr + span); row++) {
        for (let col = Math.max(0, mc - span); col <= Math.min(cells - 1, mc + span); col++) {
          const x = (offset + (col + 0.5) * pitch - device / 2) / scale;
          const y = (device / 2 - (offset + (row + 0.5) * pitch)) / scale;
          const lit = moonLevel(x, y, pitch / 2 / scale, moon, BAYER[(row & 3) * 4 + (col & 3)]!);
          if (lit) moonCells.set(row * cells + col, lit);
        }
      }
    }
    const ringOver = (key: number) => {
      if (!moon || !moonCells.has(key)) return true;
      const front = moon.near && ringMap?.map.get(key)?.near === true;
      if (front) moonCells.delete(key);
      return front;
    };
    const ringOf = (key: number, row: number, col: number) => {
      const cell = ringMap?.map.get(key);
      if (!cell) return null;
      const value = ringValue(cell, pose.ringTurn, lattice(col, row, 7), ringGain, !crisp);
      return { cell, value: crisp ? crispRing(cell, value) : value };
    };
    for (let row = lo; row <= hi; row++) {
      const cy = device / 2 - (offset + (row + 0.5) * pitch);
      for (let col = lo; col <= hi; col++) {
        const cx = offset + (col + 0.5) * pitch - device / 2;
        const dither = crisp ? 0 : BAYER[(row & 3) * 4 + (col & 3)]!;
        const x = cx / half, y = cy / half;
        const key = row * cells + col;
        // The ball's square under the moon's near half is the moon's.
        if (moon?.near && moonCells.has(key) && !ringMap?.map.get(key)?.near) continue;
        const { level, size, ring: isRing } = pointLevel(x, y, pose.angle, pose.gain, dither, ringOf(key, row, col), planetCells >= 20, bands);
        if (isRing && !ringOver(key)) continue;
        if (surface && isRing && x * x + y * y < RADIUS * RADIUS) {
          // A translucent near-ring dot overlays the face on its sibling
          // canvas. It must not punch a moving hole in the face beneath it.
          const face = pointLevel(x, y, pose.angle, pose.gain, dither, null, false, bands);
          if (face.level > 0) put(row, col, face.level, face.size, false);
        }
        // size > 0: on the ball (off it, pointLevel draws nothing).
        const shown = crisp && !isRing && size > 0 ? crispBall(level) : level;
        if (shown > 0) put(row, col, shown, crisp && isRing ? 1 : size, isRing);
      }
    }
    // The visible rings beyond the central box.
    if (ringMap) {
      for (const { row, col, cell, seed } of ringMap.list) {
        if (row >= lo && row <= hi && col >= lo && col <= hi) continue;
        if (!ringOver(row * cells + col)) continue;
        const value = ringValue(cell, pose.ringTurn, seed, ringGain, !crisp);
        const level = Math.min(LEVELS, Math.round((crisp ? crispRing(cell, value) : value) * LEVELS + (crisp ? 0 : BAYER[(row & 3) * 4 + (col & 3)]! * 0.5)));
        if (level > 0) put(row, col, level, crisp ? 1 : RING_DOT, true);
      }
    }
    paths.forEach((path, level) => { ctx!.globalAlpha = level / LEVELS; ctx!.fill(path); });
    if (pick) {
      lastBeat = beat;
      if (nextBlink) blinks[slot] = nextBlink;
    }
    if (accent && !still?.matches) {
      ctx.fillStyle = accent;
      for (const blink of blinks) {
        if (!blink) continue;
        const phase = (blinkTime - blink.start) / blinkDuration;
        if (phase >= 1) continue;
        ctx.globalAlpha = Math.sin(Math.PI * phase) ** 2;
        ctx.fillRect(blink.x, blink.y, blink.side, blink.side);
      }
    }
    ringContext?.clearRect(0, 0, device, device);
    const ringTarget = ringContext ?? ctx;
    ringTarget.fillStyle = ringInk;
    ringPaths.forEach((path, level) => { ringTarget.globalAlpha = level / LEVELS; ringTarget.fill(path); });
    if (moonCells.size) {
      // The moon in the backend's accent, one path per grey step, like the ball.
      const moonPaths: Path2D[] = [];
      for (const [key, { level, size }] of moonCells) {
        const side = Math.max(1, Math.round(dot * size));
        const inset = Math.floor((pitch - side) / 2);
        (moonPaths[level] ??= new Path2D()).rect(offset + (key % cells) * pitch + inset, offset + Math.floor(key / cells) * pitch + inset, side, side);
      }
      ringTarget.fillStyle = accent;
      moonPaths.forEach((path, level) => { ringTarget.globalAlpha = level / LEVELS; ringTarget.fill(path); });
    }
    ringTarget.globalAlpha = 1;
    ctx.globalAlpha = 1;
  };

  const tick = (now: number) => {
    frame = 0;
    if (!running) return;
    const fps = kind === 'working' || level > 0 || shown > 0.01 ? ACTIVE_FPS : IDLE_FPS;
    if (!frameDue(now, drawnAt, fps)) { frame = requestAnimationFrame(tick); return; }
    drawnAt = now;
    const dt = Math.min(0.15, (now - (last || now)) / 1000);
    last = now;
    energy += ((kind === 'working' ? 1 : 0) - energy) * Math.min(1, (dt * 1000) / ENERGY_MS);
    const spin = dt * (idleRate + (workRate - idleRate) * energy);
    angle = (angle + spin) % TAU;
    ringTurn += spin;
    if (accent) { blinkTime += dt; moonTurn = (moonTurn + dt * moonRate) % TAU; }
    breath = (breath + dt / BREATH_SECONDS) % 1;
    shown += (level - shown) * Math.min(1, dt / 0.25);
    draw();
    // Let the renderer sleep between paints, including on 120 Hz screens.
    wake = setTimeout(() => { frame = requestAnimationFrame(tick); }, 1000 / fps - 5);
  };

  const sync = () => {
    const live = visible && !paused && !stale && document.hasFocus() && canvas.isConnected && !still?.matches
      && (typeof document === 'undefined' || document.visibilityState !== 'hidden');
    if (live && !running) { running = true; last = 0; frame = requestAnimationFrame(tick); }
    if (!live && running) { running = false; clearTimeout(wake); cancelAnimationFrame(frame); frame = 0; }
    if (!live && !paused) draw();
  };

  const app = canvas.closest('.app');
  const staleWatch = app && typeof MutationObserver === 'function'
    ? new MutationObserver(() => { const s = app.classList.contains('is-stale'); if (s !== stale) { stale = s; sync(); } })
    : null;
  staleWatch?.observe(app!, { attributes: true, attributeFilter: ['class'] });
  stale = app?.classList.contains('is-stale') ?? false;
  const sizer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { resize(); draw(); }) : null;
  sizer?.observe(canvas);
  const seen = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => { visible = entries.at(-1)?.isIntersecting ?? true; sync(); })
    : null;
  seen?.observe(canvas);
  window.addEventListener('focus', sync);
  window.addEventListener('blur', sync);
  document.addEventListener('visibilitychange', sync);
  still?.addEventListener?.('change', sync);

  readStyle();
  resize();
  draw();
  sync();

  return {
    setKind(next) {
      if (next === kind) return;
      kind = next;
      readStyle();
      if (!running) { energy = kind === 'working' ? 1 : 0; if (!paused) draw(); }
    },
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      sync();
    },
    setLevel(next) {
      level = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 0;
    },
    dispose() {
      poses.delete(canvas);
      running = false;
      cancelAnimationFrame(frame);
      staleWatch?.disconnect();
      sizer?.disconnect();
      seen?.disconnect();
      clearTimeout(wake);
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', sync);
      document.removeEventListener('visibilitychange', sync);
      still?.removeEventListener?.('change', sync);
    },
  };
}
