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

import {
  bandsFor, BAYER, CRISP_BANDS, crispBall, crispRing, globeCells, lattice, LEVELS, MOON_PARK,
  moonAt, moonLevel, pointLevel, RADIUS, RING_DOT, RING_SPAN, ringCells, ringGrid, ringValue,
  START_ANGLE, TAU, type RingCell,
} from '../../../shared/planet.ts';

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
// Other views of the canvas agent sample its current pose.
const poses = new WeakMap<HTMLCanvasElement, { angle: number; gain: number; ringTurn: number }>();

/**
 * Draws the turning globe on `canvas`, which CSS sizes (square). Returns a handle; dispose() stops
 * everything it started.
 */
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
