// The globes on the board (a project orchestrator's, on its card in every zone): the canvas agent's
// pixel planet without its rings (idleGlobe.ts, sphere3d.ts), turning slowly about its leaning axis
// under a light that holds still. Any number of them cost about what one does:
//
// - One clock. Every globe shows the same turn, so one picture of the planet is drawn a frame and
//   copied to each globe that can be seen. The clock is the field's, not a globe's: a globe redrawn
//   at another size, or back in view, shows the turn the others show.
// - One loop: 12 frames a second, and only while a turning globe is in view, the window is shown
//   and has focus, the reader is reachable (`.app.is-stale`) and motion is allowed. Otherwise
//   nothing is scheduled at all. React is never told: no state, no props, no re-render.
// - The picture follows the size it has on the screen (its box times the board's zoom), not its box:
//     detail  from 36 px across  the planet, its land and terminator, turning;
//     simple  from 22 px         the same ball without its air, holding still;
//     dot     below that         a smooth lit disc, no pixels.
//   It is cut again for that size: the squares keep their size on the screen (boardGrid: the pitch
//   the globe has at 100%), so a globe seen closer has more of them, not larger ones, and one seen
//   from further has fewer; it is never a shrunken, shimmering copy of the large one, and as bright
//   at every zoom. While the view is still moving the picture it has is only scaled (by the
//   compositor, with the rest of the board); it is cut again once the view rests (SETTLE_MS), or
//   sooner if it has drifted DRIFT times from its size. A change of picture cross-fades (--t-base),
//   and the tiers overlap by TIER_SLACK either side, so a zoom that rests on an edge does not flip
//   between two pictures.
// - At rest each canvas is put on whole device pixels, one of its pixels to one of the screen's
//   (place, below): a pan or a zoom leaves the board at a fraction of a pixel, where the squares
//   would blur into their gaps.
//
// The globe's box never changes, so nothing here moves the layout. See docs/motion.md.

import { cssSeconds, frameDue, turnRate } from './idleGlobe.ts';
import { crispBall, landAt, LEVELS, pointLevel, RADIUS, sphereAt, START_ANGLE } from '../../../shared/planet.ts';
import { LIGHT } from '../../../shared/sphere3d.ts';

const TAU = Math.PI * 2;

// ---- which picture, at which size (pure: boardGlobes.test.ts) ----

export type GlobeTier = 'detail' | 'simple' | 'dot';

/** From this many CSS pixels across on the screen the planet turns: about 24 squares across, enough
    for the land to read as land while it moves. Below it a coast is a square or two, and a turn
    is a flicker. */
export const DETAIL_FROM = 36;
/** From this many the ball is still drawn in squares (about 15 across, still round); below it the
    squares are too few for a circle, and it is a smooth disc. */
export const SIMPLE_FROM = 22;
/** A tier is kept this far past its edge, either way. */
export const TIER_SLACK = 2;

const ORDER: readonly GlobeTier[] = ['dot', 'simple', 'detail'];

/** The picture for a globe `diameter` CSS pixels across on the screen. `prev`, the one it shows now,
    is kept until the size is TIER_SLACK past the edge. */
export function tierFor(diameter: number, prev: GlobeTier | null = null): GlobeTier {
  const at = prev === null ? -1 : ORDER.indexOf(prev);
  const edge = (from: number, tier: number) => (prev === null ? from : at >= tier ? from - TIER_SLACK : from + TIER_SLACK);
  if (diameter >= edge(DETAIL_FROM, 2)) return 'detail';
  if (diameter >= edge(SIMPLE_FROM, 1)) return 'simple';
  return 'dot';
}

/** The largest picture kept, in device pixels: beyond it the compositor enlarges it. */
export const MAX_RASTER = 384;
/** The canvas's own size, in device pixels, for a globe `diameter` CSS pixels across on the screen. */
export const rasterFor = (diameter: number, ratio: number): number =>
  Math.max(8, Math.min(MAX_RASTER, Math.round(diameter * Math.min(3, Math.max(1, ratio)))));

/** While the zoom moves, a picture is cut for one of a few sizes only (each about a quarter larger
    than the last), so globes coming into view through a zoom share a picture, not one each. */
export const steppedRaster = (raster: number): number => Math.round(2 ** (Math.round(Math.log2(Math.max(1, raster)) * 3) / 3));

/** While the zoom moves, a picture is only scaled until it is this many times off its size. */
export const DRIFT = 1.5;
export const drifted = (want: number, have: number): boolean => have <= 0 || want / have > DRIFT || have / want > DRIFT;

/** The view has come to rest when it has not moved for this long (ms). */
export const SETTLE_MS = 140;
/** Frames a second while a globe turns: the idle globe's pace at rest. */
export const SPIN_FPS = 12;

// ---- the planet's picture (pure) ----

/** The ringless, crisp planet on a canvas `device` pixels across, worked out once for that size: the
    squares on the ball (where, how large, the point of the planet under each before any turn, and
    its light) and the air's, which do not turn. The same cells, sizes and grey steps as the idle
    globe draws for `crisp` without a ring (boardGlobes.test.ts holds them equal). */
export interface Face {
  device: number;
  /** x, y and side of each square on the ball, in device pixels. */
  rects: Int16Array;
  /** For each: the point under it at no turn (bodyPoint: x, y, z), then its light. */
  body: Float64Array;
  count: number;
  /** The air's squares: x, y, side, grey step. */
  air: Int16Array;
}

/** The most squares across a picture: beyond it they grow instead. */
export const MAX_CELLS = 96;

/** The grid for a picture `device` pixels across: squares of the size the crisp globe has at 100%
    (about one to 1.5 CSS pixels: globeCells at that pace), whatever the zoom, so the board's globes
    are one LED panel at every size. All whole device pixels; the grid is centred. */
export function boardGrid(device: number, ratio: number): { cells: number; pitch: number; dot: number; offset: number } {
  const pitch = Math.max(2, Math.floor(1.5 * ratio), Math.ceil(device / MAX_CELLS));
  const cells = Math.floor(device / pitch);
  const dot = Math.max(1, pitch - Math.max(1, Math.round(pitch / 4)));
  return { cells, pitch, dot, offset: Math.floor((device - cells * pitch) / 2) };
}

export function faceFor(device: number, ratio: number, air = true): Face {
  const { cells, pitch, dot, offset } = boardGrid(device, ratio);
  const half = device / 2;
  const airOn = air && device / pitch >= 20;
  const reach = half * 1.12;
  const lo = Math.max(0, Math.floor((half - reach - offset) / pitch));
  const hi = Math.min(cells - 1, Math.ceil((half + reach - offset) / pitch));
  const rects: number[] = [], body: number[] = [], airs: number[] = [];
  for (let row = lo; row <= hi; row++) {
    const y = (half - (offset + (row + 0.5) * pitch)) / half;
    for (let col = lo; col <= hi; col++) {
      const x = (offset + (col + 0.5) * pitch - half) / half;
      const at = pointLevel(x, y, 0, 1, 0, null, airOn, null);
      if (at.size <= 0) continue;
      const side = Math.max(1, Math.round(dot * at.size));
      const inset = Math.floor((pitch - side) / 2);
      const px = offset + col * pitch + inset, py = offset + row * pitch + inset;
      if (at.air) { airs.push(px, py, side, crispBall(at.level)); continue; }
      const hit = sphereAt(x / RADIUS, y / RADIUS, 0)!;
      rects.push(px, py, side);
      body.push(hit.p[0], hit.p[1], hit.p[2], hit.shade);
    }
  }
  return { device, rects: Int16Array.from(rects), body: Float64Array.from(body), count: rects.length / 3, air: Int16Array.from(airs) };
}

const POINT: [number, number, number] = [0, 0, 0];

/** The grey step (1 to LEVELS) of the face's `i`th square once the planet has turned `angle`
    (its cosine and sine given). */
export function faceLevel(face: Face, i: number, cos: number, sin: number): number {
  const b = face.body, o = i * 4;
  POINT[0] = b[o]! * cos - b[o + 2]! * sin;
  POINT[1] = b[o + 1]!;
  POINT[2] = b[o]! * sin + b[o + 2]! * cos;
  const surface = 0.16 + 0.84 * landAt(POINT);
  const value = surface * b[o + 3]! * 1.08;
  return crispBall(Math.max(0, Math.min(LEVELS, Math.round(value * LEVELS))));
}

/** What the field draws with: a 2D canvas's context, or a stand-in for one (the tests'). */
export type Ctx = Pick<CanvasRenderingContext2D, 'clearRect' | 'drawImage' | 'beginPath' | 'rect' | 'arc' | 'fill' | 'fillRect' | 'createRadialGradient' | 'globalAlpha' | 'globalCompositeOperation' | 'fillStyle'>;
export interface GlobeCanvas { width: number; height: number; getContext(kind: '2d'): Ctx | null }

const buckets: number[][] = Array.from({ length: LEVELS + 1 }, () => []);

/** Draws the planet turned by `angle`: one path a grey step, as the idle globe does. */
export function drawFace(ctx: Ctx, face: Face, angle: number, ink: string): void {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  for (const b of buckets) b.length = 0;
  const { rects, air } = face;
  for (let i = 0; i < face.count; i++) buckets[faceLevel(face, i, cos, sin)]!.push(rects[i * 3]!, rects[i * 3 + 1]!, rects[i * 3 + 2]!);
  for (let i = 0; i < air.length; i += 4) buckets[air[i + 3]!]!.push(air[i]!, air[i + 1]!, air[i + 2]!);
  ctx.clearRect(0, 0, face.device, face.device);
  ctx.fillStyle = ink;
  for (let level = 1; level <= LEVELS; level++) {
    const b = buckets[level]!;
    if (b.length === 0) continue;
    ctx.globalAlpha = level / LEVELS;
    ctx.beginPath();
    for (let i = 0; i < b.length; i += 3) ctx.rect(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 2]!);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** How much ink the smooth disc carries on its lit side, and how much of it the night side loses:
    set so the disc is about as bright as the ball of squares it stands in for (whose squares cover
    under half their cells), and the change between them is not a flash. */
const DOT_INK = 0.36;
const DOT_NIGHT = 0.7;

/** The smallest picture: a smooth disc the ball's size, lit from the same upper left, no squares. */
export function drawDot(ctx: Ctx, device: number, ink: string): void {
  const c = device / 2, r = c * RADIUS;
  const lit = Math.hypot(LIGHT[0], LIGHT[1]);
  const lx = c + (LIGHT[0] / lit) * r * 0.5, ly = c - (LIGHT[1] / lit) * r * 0.5;
  ctx.clearRect(0, 0, device, device);
  ctx.globalAlpha = DOT_INK;
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, TAU);
  ctx.fill();
  // The night side: ink taken away toward the lower right, so the disc still reads as a lit ball.
  const night = ctx.createRadialGradient(lx, ly, r * 0.35, lx, ly, r * 1.7);
  night.addColorStop(0, 'rgba(0, 0, 0, 0)');
  night.addColorStop(1, `rgba(0, 0, 0, ${DOT_NIGHT})`);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = night;
  ctx.fillRect(0, 0, device, device);
  ctx.globalCompositeOperation = 'source-over';
}

// ---- the field: every globe, one clock, one loop ----

/** The page as the field needs it (the tests give it a clock and a frame queue of their own). */
export interface FieldEnv {
  now(): number;
  frame(run: (now: number) => void): number;
  cancelFrame(id: number): void;
  later(run: () => void, ms: number): number;
  cancelLater(id: number): void;
  /** Device pixels to the CSS pixel. */
  ratio(): number;
  /** A canvas of the field's own, off the page, for a picture every globe copies. */
  surface(): GlobeCanvas;
}

export interface BoardGlobe {
  /** Its box changed (CSS pixels across). */
  setSize(css: number): void;
  /** Whether it is in view. Out of view it is not drawn, and does not keep the loop running. */
  setVisible(visible: boolean): void;
  /** The picture it shows, or is on its way to. */
  readonly tier: GlobeTier;
  readonly raster: number;
  readonly visible: boolean;
  readonly board: boolean;
  remove(): void;
}

interface Globe {
  canvas: GlobeCanvas;
  ctx: Ctx | null;
  css: number;
  /** On the board: its size on the screen follows the board's zoom. */
  board: boolean;
  /** A fixed-size request moon keeps its turning face even at 22px. */
  fixedDetail: boolean;
  ink: string;
  visible: boolean;
  tier: GlobeTier;
  raster: number;
  /** The picture it is cross-fading from, and since when. */
  from: { key: string; at: number } | null;
  /** Its size changed during a cross-fade: aim again when the fade ends. */
  again: boolean;
  painted: boolean;
  dirty: boolean;
}

interface Picture { tier: GlobeTier; raster: number; ink: string; canvas: GlobeCanvas; ctx: Ctx; face: Face | null; angle: number | null }

const keyOf = (g: { tier: GlobeTier; raster: number; ink: string }): string => `${g.tier}|${g.raster}|${g.ink}`;
const ease = (t: number) => t * t * (3 - 2 * t);

export class GlobeField {
  /** Seconds a turn (--t-globe-board), and the cross-fade between two pictures in ms (--t-base). */
  turnSeconds = 30;
  fadeMs = 180;
  /** How far the planet has turned (radians). It only moves while a turning globe is being shown. */
  angle = START_ANGLE;
  /** For the tests and for measuring: frames run, pictures of the planet drawn, copies to a globe. */
  readonly stats = { frames: 0, renders: 0, blits: 0 };

  private readonly env: FieldEnv;
  private readonly globes = new Set<Globe>();
  private readonly moonFrames = new Set<(dt: number) => void>();
  onMoonFrame(listener: (elapsedMs: number) => void): () => void {
    this.moonFrames.add(listener);
    return () => this.moonFrames.delete(listener);
  }

  private readonly pictures = new Map<string, Picture>();
  private k = 1;
  private hidden = false;
  private focused = true;
  private stale = false;
  private still = false;
  private pending = 0;
  private sleep = 0;
  private settle = 0;
  private moved = false;
  /** The zoom has changed since the view last rested. */
  private zooming = false;
  private movedAt = 0;
  private settled = false;
  private placing = false;
  private spunAt: number | null = null;
  /** Called after a frame in which a globe's picture changed size, or the view came to rest: the
      page puts each canvas on whole device pixels (place). */
  onRest: (() => void) | null = null;

  constructor(env: FieldEnv) { this.env = env; }

  get size(): number { return this.globes.size; }
  /** Pictures of the planet kept now: one for each size and tier in view, and none while none is. */
  get kept(): number { return this.pictures.size; }
  /** Whether a frame or a timer is waiting: false means the field costs nothing until something changes. */
  get scheduled(): boolean { return this.pending !== 0 || this.sleep !== 0 || this.settle !== 0; }

  add(canvas: GlobeCanvas, { css, board = false, fixedDetail = false, ink, visible = true }: {
    css: number; board?: boolean; fixedDetail?: boolean; ink: string; visible?: boolean;
  }): BoardGlobe {
    let ctx: Ctx | null = null;
    try { ctx = canvas.getContext('2d'); } catch { ctx = null; }
    const d = css * (board ? this.k : 1);
    const g: Globe = {
      canvas, ctx, css, board, fixedDetail, ink, visible, tier: fixedDetail ? 'detail' : tierFor(d),
      raster: rasterFor(d, this.env.ratio()), from: null, again: false, painted: false, dirty: true,
    };
    this.globes.add(g);
    // Its first picture at once, so a card never arrives with an empty globe.
    if (visible) this.paint(g, this.env.now());
    this.placing = true;
    this.wake();
    const field = this;
    return {
      setSize(next) { if (next > 0 && next !== g.css) { g.css = next; field.aim(g, field.env.now()); field.wake(); } },
      setVisible(next) {
        if (next === g.visible) return;
        g.visible = next;
        // What it missed out of view (a zoom, the turn) it shows at once: nobody saw the change.
        if (next) { g.from = null; g.painted = false; g.dirty = true; field.placing = true; field.aim(g, field.env.now()); }
        field.wake();
      },
      get tier() { return g.tier; },
      get raster() { return g.raster; },
      get visible() { return g.visible; },
      get board() { return g.board; },
      remove() {
        field.globes.delete(g);
        if (field.globes.size === 0) field.rest(); else field.wake();
      },
    };
  }

  /** The board's view moved (a pan, a zoom, a trip): `k` is its zoom. Globes on the board are that
      many times their box on the screen. Called on every move, so it does next to nothing: the
      pictures are seen to once the view rests. */
  view(k: number): void {
    const zoomed = k > 0 && k !== this.k;
    if (zoomed) this.k = k;
    if (this.globes.size === 0) return;
    this.movedAt = this.env.now();
    if (!this.settle) this.settle = this.env.later(this.rested, SETTLE_MS);
    if (zoomed) { this.moved = true; this.zooming = true; this.wake(); }
  }

  private rested = (): void => {
    const left = SETTLE_MS - (this.env.now() - this.movedAt);
    if (left > 1) { this.settle = this.env.later(this.rested, left); return; }
    this.settle = 0;
    this.settled = true;
    this.zooming = false;
    this.wake();
  };

  /** The screen's pixel ratio may have changed (the window moved to another display). */
  remeasure(): void {
    if (this.globes.size === 0) return;
    this.settled = true;
    this.wake();
  }

  /** The window: `hidden` (minimised, or behind others entirely), `focused`, the reader `stale`
      (unreachable), and `still` (reduced motion). Hidden, nothing is drawn; without focus, stale or
      still, the globes hold their frame. */
  setWindow(next: { hidden?: boolean; focused?: boolean; stale?: boolean; still?: boolean }): void {
    this.hidden = next.hidden ?? this.hidden;
    this.focused = next.focused ?? this.focused;
    this.stale = next.stale ?? this.stale;
    this.still = next.still ?? this.still;
    if (this.hidden) { this.pause(); return; }
    this.wake();
  }

  /** Whether the globes may turn now. */
  private get live(): boolean { return !this.hidden && this.focused && !this.stale && !this.still; }

  private pause(): void {
    if (this.pending) this.env.cancelFrame(this.pending);
    if (this.sleep) this.env.cancelLater(this.sleep);
    this.pending = 0; this.sleep = 0; this.spunAt = null;
  }

  /** No globe left: nothing waits, and the pictures are let go. */
  private rest(): void {
    this.pause();
    if (this.settle) this.env.cancelLater(this.settle);
    this.settle = 0; this.moved = false; this.settled = false; this.zooming = false;
    this.sweep();
  }

  private wake(): void {
    if (this.hidden || this.pending || this.globes.size === 0) return;
    if (this.sleep) { this.env.cancelLater(this.sleep); this.sleep = 0; }
    this.pending = this.env.frame(this.run);
  }

  /** Points a globe at the picture for its size now. In view, a change cross-fades. */
  private aim(g: Globe, now: number): void {
    const d = g.css * (g.board ? this.k : 1);
    const tier = g.fixedDetail ? 'detail' : tierFor(d, g.tier);
    const exact = rasterFor(d, this.env.ratio());
    // Mid-zoom the picture it has will do while it is near its size; a new one is one of the shared sizes.
    if (this.zooming && g.board && tier === g.tier && !drifted(exact, g.raster)) return;
    const raster = this.zooming && g.board ? Math.min(MAX_RASTER, steppedRaster(exact)) : exact;
    if (tier === g.tier && raster === g.raster) return;
    if (g.from) { g.again = true; return; }
    const key = keyOf(g);
    if (g.visible && g.painted && this.live && this.fadeMs > 0 && this.pictures.has(key)) g.from = { key, at: now };
    g.tier = tier; g.raster = raster; g.dirty = true;
    this.placing = true;
  }

  private picture(g: Globe): Picture | null {
    const key = keyOf(g);
    let p = this.pictures.get(key);
    if (!p) {
      const canvas = this.env.surface();
      canvas.width = g.raster; canvas.height = g.raster;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      p = { tier: g.tier, raster: g.raster, ink: g.ink, canvas, ctx, face: null, angle: null };
      this.pictures.set(key, p);
    }
    // Only the turning picture is drawn again, and only when the planet has turned since.
    const angle = p.tier === 'detail' ? this.angle : START_ANGLE;
    if (p.angle !== angle) {
      if (p.tier === 'dot') drawDot(p.ctx, p.raster, p.ink);
      else drawFace(p.ctx, p.face ??= faceFor(p.raster, Math.min(3, Math.max(1, this.env.ratio())), p.tier === 'detail'), angle, p.ink);
      p.angle = angle;
      this.stats.renders++;
    }
    return p;
  }

  private paint(g: Globe, now: number): void {
    const ctx = g.ctx;
    if (!ctx) { g.dirty = false; g.from = null; return; }
    const to = this.picture(g);
    if (!to) { g.dirty = false; g.from = null; return; }
    const size = g.raster;
    if (g.canvas.width !== size || g.canvas.height !== size) { g.canvas.width = size; g.canvas.height = size; }
    else ctx.clearRect(0, 0, size, size);
    const old = g.from ? this.pictures.get(g.from.key) : undefined;
    const t = g.from && old ? (now - g.from.at) / this.fadeMs : 1;
    if (t < 1 && old) {
      // An exact cross-fade: the two pictures' shares add up to one everywhere.
      const e = ease(Math.max(0, t));
      ctx.globalAlpha = 1 - e;
      ctx.drawImage(old.canvas as CanvasImageSource, 0, 0, size, size);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = e;
      ctx.drawImage(to.canvas as CanvasImageSource, 0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    } else {
      ctx.drawImage(to.canvas as CanvasImageSource, 0, 0);
      if (g.from) {
        g.from = null;
        // The size moved on while it faded: once more, from what it shows now.
        if (g.again) { g.again = false; g.painted = true; this.aim(g, now); }
      }
    }
    g.painted = true;
    g.dirty = g.from !== null && (t >= 1 || !old);
    this.stats.blits++;
  }

  /** Lets go of every picture no globe in view shows or is fading from. */
  private sweep(): void {
    if (this.pictures.size === 0) return;
    const used = new Set<string>();
    for (const g of this.globes) {
      if (!g.visible) continue;
      used.add(keyOf(g));
      if (g.from) used.add(g.from.key);
    }
    for (const [key, p] of this.pictures) {
      if (used.has(key)) continue;
      p.canvas.width = 0; p.canvas.height = 0;
      this.pictures.delete(key);
    }
  }

  private run = (now: number): void => {
    this.pending = 0;
    this.stats.frames++;
    if (this.hidden) return;

    if (this.settled || this.moved) {
      const ratio = this.env.ratio();
      for (const g of this.globes) {
        if (this.settled) this.aim(g, now);
        // Still zooming: only a picture far off its size is cut again.
        else if (g.visible && g.board && drifted(rasterFor(g.css * this.k, ratio), g.raster)) this.aim(g, now);
      }
      if (this.settled) this.placing = true;
      this.moved = false; this.settled = false;
    }

    let spinning = false;
    if (this.live) for (const g of this.globes) if (g.visible && g.tier === 'detail') { spinning = true; break; }
    let elapsed = 0;
    let turned = false;
    if (!spinning) this.spunAt = null;
    // Back from a pause it carries on from where it stopped: the time away is not turned through.
    else if (this.spunAt === null) this.spunAt = now;
    else if (frameDue(now, this.spunAt, SPIN_FPS)) {
      elapsed = Math.min(150, now - this.spunAt);
      this.angle = (this.angle + elapsed / 1000 * turnRate(this.turnSeconds)) % TAU;
      this.spunAt = now;
      turned = true;
    }

    let fading = false;
    let moonVisible = false;
    for (const g of this.globes) {
      if (!g.visible) continue;
      if (g.fixedDetail) moonVisible = true;
      if (g.dirty || g.from || (turned && g.tier === 'detail')) this.paint(g, now);
      if (g.from || g.dirty) fading = true;
    }
    if (turned && moonVisible) for (const notify of this.moonFrames) notify(elapsed);
    this.sweep();
    if (this.placing) { this.placing = false; this.onRest?.(); }

    // A cross-fade runs at the display's pace for its few frames; the turn sleeps between its own.
    if (fading) this.pending = this.env.frame(this.run);
    else if (spinning) this.sleep = this.env.later(() => { this.sleep = 0; this.wake(); }, 1000 / SPIN_FPS - 5);
  };
}

// ---- the page ----

interface Page {
  field: GlobeField;
  handles: Map<HTMLCanvasElement, BoardGlobe>;
  seen: IntersectionObserver;
  sized: ResizeObserver | null;
  staleWatch: MutationObserver | null;
  stop(): void;
}

let field: GlobeField | null = null;
let page: Page | null = null;

const pageEnv = (): FieldEnv => ({
  now: () => performance.now(),
  frame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  later: (run, ms) => window.setTimeout(run, ms),
  cancelLater: (id) => window.clearTimeout(id),
  ratio: () => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1),
  surface: () => document.createElement('canvas'),
});

const shared = (): GlobeField => (field ??= new GlobeField(pageEnv()));

/** The board's view moved, and its zoom is `k`: from the view (Canvas.tsx), on every move of it. */
export function boardScale(k: number): void {
  if (typeof window === 'undefined') return;
  shared().view(k);
}

/** What `place` last gave each canvas, so a rest that changes nothing writes nothing. */
const placed = new WeakMap<HTMLCanvasElement, string>();

/**
 * Where a canvas `raster` device pixels across goes in a box whose edge is at `edge` and which is
 * `span` across (CSS pixels on the screen), at `ratio` device pixels to the CSS pixel and `scale`
 * screen pixels to one of the box's own: centred, its edge moved (by under half a device pixel)
 * onto a whole one. In the box's own pixels.
 */
export function snapOffset(edge: number, span: number, raster: number, ratio: number, scale: number): number {
  const at = edge * ratio + (span * ratio - raster) / 2;
  return (Math.round(at) - edge * ratio) / (ratio * scale);
}

/** Puts every globe in view on the board on whole device pixels, one of its canvas's pixels to one
    of the screen's: all the reads, then the writes. A picture not cut for the size it has now (the
    largest kept, or one still being scaled) fills its box as CSS has it. */
function place(p: Page): void {
  const ratio = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  const reads: { canvas: HTMLCanvasElement; rect: DOMRect; scale: number; raster: number }[] = [];
  for (const [canvas, globe] of p.handles) {
    const box = canvas.parentElement;
    if (!globe.visible || !globe.board || !box) continue;
    const rect = box.getBoundingClientRect();
    if (!(rect.width > 0) || !(box.offsetWidth > 0)) continue;
    reads.push({ canvas, rect, scale: rect.width / box.offsetWidth, raster: globe.raster });
  }
  for (const { canvas, rect, scale, raster } of reads) {
    const exact = Math.abs(rect.width * ratio - raster) <= 1.5;
    const size = raster / (ratio * scale);
    const next = exact ? `${size.toFixed(3)} ${snapOffset(rect.left, rect.width, raster, ratio, scale).toFixed(3)} ${snapOffset(rect.top, rect.height, raster, ratio, scale).toFixed(3)}` : '';
    if ((placed.get(canvas) ?? '') === next) continue;
    placed.set(canvas, next);
    const style = canvas.style;
    if (!exact) { style.inset = ''; style.width = ''; style.height = ''; style.translate = ''; continue; }
    const [, x, y] = next.split(' ');
    style.inset = '0 auto auto 0';
    style.width = `${size}px`; style.height = `${size}px`;
    style.translate = `${x}px ${y}px`;
  }
}

function openPage(canvas: HTMLCanvasElement): Page {
  const f = shared();
  const handles = new Map<HTMLCanvasElement, BoardGlobe>();
  const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const app = canvas.closest('.app');
  const windowNow = () => f.setWindow({ hidden: document.visibilityState === 'hidden', focused: document.hasFocus(), still: still?.matches ?? false, stale: app?.classList.contains('is-stale') ?? false });
  const remeasure = () => f.remeasure();
  // A little past the edge, so a globe scrolled into view already shows the turn the others do.
  const seen = new IntersectionObserver((entries) => { for (const e of entries) handles.get(e.target as HTMLCanvasElement)?.setVisible(e.isIntersecting); }, { rootMargin: '48px' });
  // Its box's size, not the canvas's own, which `place` sets.
  const sized = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => { for (const e of entries) for (const c of e.target.children) handles.get(c as HTMLCanvasElement)?.setSize((e.target as HTMLElement).clientWidth); })
    : null;
  const staleWatch = app && typeof MutationObserver === 'function' ? new MutationObserver(windowNow) : null;
  staleWatch?.observe(app!, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('focus', windowNow);
  window.addEventListener('blur', windowNow);
  window.addEventListener('resize', remeasure);
  document.addEventListener('visibilitychange', windowNow);
  still?.addEventListener?.('change', windowNow);
  const css = getComputedStyle(canvas);
  f.turnSeconds = cssSeconds(css.getPropertyValue('--t-globe-board'), 30);
  f.fadeMs = cssSeconds(css.getPropertyValue('--t-base'), 0.18) * 1000;
  windowNow();
  const self: Page = {
    field: f, handles, seen, sized, staleWatch,
    stop() {
      f.onRest = null;
      seen.disconnect(); sized?.disconnect(); staleWatch?.disconnect();
      window.removeEventListener('focus', windowNow);
      window.removeEventListener('blur', windowNow);
      window.removeEventListener('resize', remeasure);
      document.removeEventListener('visibilitychange', windowNow);
      still?.removeEventListener?.('change', windowNow);
    },
  };
  f.onRest = () => place(self);
  return self;
}

/** Puts a globe on `canvas`, which CSS sizes (square). Returns what takes it off again. Every
    globe on the page shares one field, one set of observers and one loop. */
export function mountBoardGlobe(canvas: HTMLCanvasElement, fixedDetail = false): () => void {
  const p = (page ??= openPage(canvas));
  const box = canvas.parentElement;
  const globe = p.field.add(canvas, {
    fixedDetail, css: box?.clientWidth || canvas.clientWidth || 58,
    board: canvas.closest('.board') !== null, ink: getComputedStyle(canvas).color || '#f1f1f1',
  });
  p.handles.set(canvas, globe);
  p.seen.observe(canvas);
  if (box) p.sized?.observe(box);
  return () => {
    p.seen.unobserve(canvas);
    if (box) p.sized?.unobserve(box);
    p.handles.delete(canvas);
    placed.delete(canvas);
    globe.remove();
    if (p.handles.size === 0 && page === p) { p.stop(); page = null; }
  };
}

/** The field every globe on the page shares, for measuring it (and the tests). */
export const boardField = (): GlobeField => shared();
