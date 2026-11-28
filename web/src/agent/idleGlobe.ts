// The canvas agent's idle globe: a small planet drawn as a matrix of square pixels, white and greys
// on the button's dark face. The pixels hold still in a grid on the screen, as on an LED panel, and
// the planet turns behind them: each pixel shows the land or sea that is under it now, seen in
// perspective, lit from the upper left with a soft terminator, dimmer and smaller toward the rim,
// with a faint atmosphere on the lit rim, and the far side never drawn (sphere3d.ts). So the
// continents travel across a ball while every square stays on whole device pixels, crisp at any
// size: the button's 64 px globe has about 32 pixels across, the Needs-you strip's 28 px about 14.
//
// One 2D canvas, about 30 frames a second, and only while it can be seen: it stops when the window
// is hidden, when it is scrolled or clipped out of view, while the reader is unreachable
// (`.app.is-stale`), and while a call's letter globe covers it. With reduced motion it draws one
// still frame. Its ink is `--orb-ink` and its pace `--t-globe-turn` / `--t-globe-working`
// (theme.css); at work it turns faster and its brightness breathes. See docs/motion.md.

import { atmosphere, AIR, bodyPoint, dotShape, project, shade, TILT as SPHERE_TILT } from './sphere3d.ts';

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
export function sphereAt(x: number, y: number, angle: number, tilt = TILT): { z: number; p: [number, number, number]; shade: number } | null {
  if (x * x + y * y >= 1) return null;
  const hit = project(x, y);
  if (!hit) return null;
  return { z: hit.mu, p: bodyPoint(hit.n, angle, tilt), shade: shade(hit) };
}

function lattice(x: number, y: number, z: number): number {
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

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((b) => (b + 0.5) / 16 - 0.5);
/** Grey steps a pixel can take; between two, the cell's place in a 4 × 4 ordered pattern decides. */
export const LEVELS = 6;
/** The planet's radius, as a share of half the canvas: the atmosphere just fits outside it. */
const RADIUS = 1 / (1 + AIR);

/** How bright the cell (col, row) of a `cells`-wide grid is, as one of the LEVELS steps (0 is not
    drawn); `size`, its square's share of a whole one (smaller toward the rim); `air`, a cell of the
    faint atmosphere just outside the rim. */
export function cellLevel(col: number, row: number, cells: number, angle: number, gain = 1): { level: number; size: number; air: boolean } {
  const x = ((col + 0.5) / cells) * 2 - 1;
  const y = 1 - ((row + 0.5) / cells) * 2;
  const dither = BAYER[(row & 3) * 4 + (col & 3)]!;
  // The disc stops a little short of the canvas edge, leaving room for the atmosphere.
  const hit = sphereAt(x / RADIUS, y / RADIUS, angle);
  if (!hit) {
    // A small globe (the Needs-you strip's) has no room for air: it would read as stray pixels.
    const air = cells >= 20 ? atmosphere(x / RADIUS, y / RADIUS) : 0;
    if (air <= 0) return { level: 0, size: 0, air: false };
    return { level: Math.max(0, Math.min(2, Math.round(air * LEVELS + dither))), size: 0.6, air: true };
  }
  const land = landAt(hit.p);
  const surface = 0.16 + 0.84 * land;
  const value = surface * hit.shade * 1.08 * gain;
  // A square cannot squash, so it shrinks to the foreshortened dot's area.
  const shape = dotShape(x / RADIUS, y / RADIUS, { mu: hit.z });
  return { level: Math.max(0, Math.min(LEVELS, Math.round(value * LEVELS + dither))), size: Math.sqrt(shape.w * shape.h), air: false };
}

// ---- the canvas ----

export type IdleGlobeKind = 'idle' | 'working' | 'needs' | 'done';

export interface IdleGlobeHandle {
  /** The agent's state: at work it turns faster and breathes. */
  setKind(kind: IdleGlobeKind): void;
  /** Covered (a call's globe is over it): it holds its last frame and stops drawing. */
  setPaused(paused: boolean): void;
  dispose(): void;
}

const FPS = 30;
const ENERGY_MS = 420;
const BREATH_SECONDS = 2.4;
/** Where it starts: a coast in view rather than open sea. */
const START_ANGLE = 0.9;

/**
 * Draws the turning globe on `canvas`, which CSS sizes (square). Returns a handle; dispose() stops
 * everything it started.
 */
export function mountIdleGlobe(canvas: HTMLCanvasElement, { kind: firstKind = 'idle' as IdleGlobeKind, angle: firstAngle = START_ANGLE } = {}): IdleGlobeHandle {
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = canvas.getContext('2d'); } catch { ctx = null; }
  const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let kind = firstKind;
  let angle = firstAngle;
  let energy = kind === 'working' ? 1 : 0;
  let breath = 0;
  let paused = false;
  let visible = true;
  let stale = false;
  let running = false;
  let frame = 0;
  let last = 0;
  let drawnAt = -Infinity;
  let ink = '#f1f1f1';
  let idleRate = turnRate(20);
  let workRate = turnRate(8);
  let device = 0;
  let ratio = 1;

  const readStyle = () => {
    const css = getComputedStyle(canvas);
    ink = css.color || ink;
    idleRate = turnRate(cssSeconds(css.getPropertyValue('--t-globe-turn'), 20));
    workRate = turnRate(cssSeconds(css.getPropertyValue('--t-globe-working'), 8));
  };
  const resize = () => {
    ratio = Math.min(3, Math.max(1, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
    const size = Math.round((canvas.clientWidth || 30) * ratio);
    if (size !== device) { device = size; canvas.width = size; canvas.height = size; }
  };

  const draw = () => {
    if (!ctx || !device) return;
    const { cells, pitch, dot, offset } = globeCells(device, ratio);
    const gain = 1 + energy * (0.1 + 0.12 * Math.sin(breath * TAU));
    ctx.clearRect(0, 0, device, device);
    ctx.fillStyle = ink;
    // One path per grey step: a handful of fills a frame, not one per pixel.
    const paths: Path2D[] = [];
    for (let row = 0; row < cells; row++) {
      for (let col = 0; col < cells; col++) {
        const { level, size } = cellLevel(col, row, cells, angle, gain);
        if (level <= 0) continue;
        // Whole device pixels: a square shrinks a pixel at a time toward the rim.
        const side = Math.max(1, Math.round(dot * size));
        const inset = Math.floor((pitch - side) / 2);
        (paths[level] ??= new Path2D()).rect(offset + col * pitch + inset, offset + row * pitch + inset, side, side);
      }
    }
    paths.forEach((path, level) => { ctx!.globalAlpha = level / LEVELS; ctx!.fill(path); });
    ctx.globalAlpha = 1;
  };

  const tick = (now: number) => {
    frame = 0;
    if (!running) return;
    frame = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    energy += ((kind === 'working' ? 1 : 0) - energy) * Math.min(1, (dt * 1000) / ENERGY_MS);
    angle = (angle + dt * (idleRate + (workRate - idleRate) * energy)) % TAU;
    breath = (breath + dt / BREATH_SECONDS) % 1;
    if (frameDue(now, drawnAt, FPS)) { drawnAt = now; draw(); }
  };

  const sync = () => {
    const live = visible && !paused && !stale && canvas.isConnected && !still?.matches
      && (typeof document === 'undefined' || document.visibilityState !== 'hidden');
    if (live && !running) { running = true; last = 0; frame = requestAnimationFrame(tick); }
    if (!live && running) { running = false; cancelAnimationFrame(frame); frame = 0; }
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
    dispose() {
      running = false;
      cancelAnimationFrame(frame);
      staleWatch?.disconnect();
      sizer?.disconnect();
      seen?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      still?.removeEventListener?.('change', sync);
    },
  };
}
