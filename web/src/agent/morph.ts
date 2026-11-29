// The canvas agent's planet becoming its panel, and the panel becoming the planet again. Only the
// ball flies: its rings stay in the corner, dimmed, an empty socket still turning, until it comes
// home. One layer over the page carries it (a shared element, FLIP: both ends are measured once,
// then only the layer moves): the ball, still turning, leaves on a bowed path, stretching along
// its way, and blooms into a surface that grows and squares off into the panel, the ball ending
// at the chat globe when present. Closing gathers the panel and eases the ball into its rings.
// The frames are plain numbers (tested); `fly` plays them. See docs/motion.md.
import { mountIdleGlobe, type IdleGlobeKind } from './idleGlobe.ts';

export interface Box { x: number; y: number; width: number; height: number }
export type FlightDir = 'open' | 'close';

export const FLIGHT_MS: Record<FlightDir, number> = { open: 460, close: 380 };
/** In flight the ball stretches along its way, by this much per pixel a millisecond, up to `STRETCH_MAX`. */
const STRETCH_PER_SPEED = 0.05;
const STRETCH_MAX = 0.2;
/** The socket's rings while the ball is away (as `.agent-orb.is-socket` in motion.css). */
export const SOCKET_OPACITY = 0.36;
/** Closing, when the rings start to wake for the ball coming in: they are full at the end of the return. */
export const RING_WAKE = 0.6;
/** Opening, by when the rings have dimmed: as the ball clears them. */
export const RING_LIFT = 0.3;
/** Keyframes per flight: about one a frame, so the path and the shape are exact, not eased between two ends. */
const SAMPLES = 28;
/** How far the path bows off the straight line, as a share of its length. */
const BOW = 0.16;
/** Closing, the surface barely shrinks at first (the power its time is raised to), while the
    panel's content fades on it; then it gathers quickly. */
const HOLD = 1.3;
/** The surface shows only once it is clearly larger than the ball: it fades in over this much of
    its growth (from a third of it on), so the ball leaves, and lands, bare. */
const BLOOM = 0.12;
export interface FlightPlan {
  /** The round button on the canvas. */
  orb: Box;
  /** How large the orb is drawn on it. */
  glyph: number;
  /** The panel where it stands when open. */
  panel: Box;
  /** The orb drawn beside the panel's title, or null when the panel shows none. */
  mark: Box | null;
  /** The panel's corner radius. */
  radius: number;
}

export interface FlightFrame {
  /** 0 to 1 through the flight. */
  offset: number;
  /** The surface, its corner radius, and how solid it is. */
  box: Box;
  radius: number;
  opacity: number;
  /** The ball on it: its centre, its size (1 as in the corner), how solid it is, and how far it is
      drawn out (`stretch` > 0) or flattened (< 0) along `angle` (degrees), keeping its volume. */
  orb: { x: number; y: number; scale: number; opacity: number; stretch: number; angle: number };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Between two sizes by ratio, so a thing forty pixels wide and one four hundred wide both seem to grow evenly. */
const grown = (a: number, b: number, t: number): number => a * Math.pow(b / a, t);
const clamp01 = (t: number): number => Math.max(0, Math.min(1, t));
const smooth = (t: number): number => t * t * (3 - 2 * t);
const outCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
const inOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const centre = (b: Box): { x: number; y: number } => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** The path's control point: the middle of the straight line, pushed off it to the upper side. */
function bow(from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const side = dx >= 0 ? 1 : -1;
  return { x: (from.x + to.x) / 2 + side * dy * BOW, y: (from.y + to.y) / 2 - side * dx * BOW };
}

/**
 * The layer at one moment. `travel` is how far along the path from the button (0) to the panel
 * (1); `grow` is how far the surface has expanded from the button's size to the panel's.
 */
export function frameAt(plan: FlightPlan, travel: number, grow: number, offset = 0): FlightFrame {
  const a = centre(plan.orb);
  const b = centre(plan.panel);
  const c = bow(a, b);
  const t = Math.min(1, travel);
  const cx = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x;
  const cy = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y;
  const g = Math.min(1, grow);
  const width = grown(plan.orb.width, plan.panel.width, g);
  const height = grown(plan.orb.height, plan.panel.height, g);
  const box = { x: cx - width / 2, y: cy - height / 2, width, height };
  const round = Math.min(width, height) / 2;
  const squared = Math.pow(clamp01(g), 0.7);
  const radius = Math.min(round, lerp(round, plan.radius, squared));
  // The orb rides the surface from its middle to where the mark is drawn on the panel.
  const ride = smooth(clamp01(g));
  const mark = plan.mark;
  const orb = mark === null
    ? { x: cx, y: cy, scale: lerp(1, 0.6, ride), opacity: 1 - smooth(clamp01(g * 2.5)), stretch: 0, angle: 0 }
    : {
        x: box.x + lerp(width / 2, mark.x + mark.width / 2 - plan.panel.x, ride),
        y: box.y + lerp(height / 2, mark.y + mark.height / 2 - plan.panel.y, ride),
        scale: lerp(1, mark.width / plan.glyph, ride),
        opacity: 1,
        stretch: 0,
        angle: 0,
      };
  return { offset, box, radius, opacity: smooth(clamp01((g - BLOOM / 3) / BLOOM)), orb };
}

/** Draws the ball out along its way in flight, by its speed (pixels a millisecond, from the
    frames either side), the direction kept continuous so it never spins between frames. */
function stretchBySpeed(frames: FlightFrame[], ms: number): void {
  let last = 0;
  frames.forEach((f, i) => {
    const a = frames[Math.max(0, i - 1)]!;
    const b = frames[Math.min(frames.length - 1, i + 1)]!;
    const dt = (b.offset - a.offset) * ms;
    const dx = b.orb.x - a.orb.x;
    const dy = b.orb.y - a.orb.y;
    const speed = dt > 0 ? Math.hypot(dx, dy) / dt : 0;
    let angle = speed > 0.05 ? (Math.atan2(dy, dx) * 180) / Math.PI : last;
    while (angle - last > 90) angle -= 180;
    while (angle - last < -90) angle += 180;
    last = angle;
    f.orb.stretch = Math.min(STRETCH_MAX, speed * STRETCH_PER_SPEED);
    f.orb.angle = angle;
  });
}

/** Both paths decelerate into their final pose. The return gathers the panel first. */
export function flightFrames(dir: FlightDir, plan: FlightPlan, samples = SAMPLES): FlightFrame[] {
  const frames: FlightFrame[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const travel = dir === 'open' ? outCubic(t) : 1 - smooth(t);
    const growth = dir === 'open' ? inOutCubic(Math.pow(t, 0.9)) : 1 - smooth(Math.pow(t, HOLD));
    frames.push(frameAt(plan, travel, growth, t));
  }
  stretchBySpeed(frames, FLIGHT_MS[dir]);
  frames[0]!.orb.stretch = 0;
  frames.at(-1)!.orb.stretch = 0;
  return frames;
}

const n = (v: number): string => String(Math.round(v * 1000) / 1000);
const px = (v: number): string => `${Math.round(v * 100) / 100}px`;

/** The surface's keyframes. It is laid out once at the panel's size and only transformed; its
    corners and border are divided by the scale so they stay round and a pixel wide on screen. */
export function shapeKeyframes(frames: FlightFrame[], panel: Box): Keyframe[] {
  return frames.map((f) => {
    const sx = f.box.width / panel.width;
    const sy = f.box.height / panel.height;
    return {
      offset: f.offset,
      transform: `translate(${px(f.box.x)}, ${px(f.box.y)}) scale(${n(sx)}, ${n(sy)})`,
      borderRadius: `${px(f.radius / sx)} / ${px(f.radius / sy)}`,
      borderWidth: `${px(1 / sy)} ${px(1 / sx)}`,
      opacity: n(f.opacity),
    };
  });
}

/** The ball's keyframes: an element the corner globe's size, moved by its centre, drawn out or
    flattened along its way (turned to it, scaled, turned back, so the planet itself never turns). */
export function orbKeyframes(frames: FlightFrame[], size: number): Keyframe[] {
  return frames.map((f) => {
    const along = 1 + f.orb.stretch;
    return {
      offset: f.offset,
      transform: `translate(${px(f.orb.x - size / 2)}, ${px(f.orb.y - size / 2)}) rotate(${n(f.orb.angle)}deg) scale(${n(along)}, ${n(1 / along)}) rotate(${n(-f.orb.angle)}deg) scale(${n(f.orb.scale)})`,
      opacity: n(f.orb.opacity),
    };
  });
}

/** The stationary rings dim on departure and brighten as the planet comes home. */
export function ringKeyframes(dir: FlightDir, samples = SAMPLES): Keyframe[] {
  return Array.from({ length: samples + 1 }, (_, i) => {
    const t = i / samples;
    const opacity = dir === 'open' ? lerp(1, SOCKET_OPACITY, smooth(clamp01(t / RING_LIFT)))
      : lerp(SOCKET_OPACITY, 1, smooth(clamp01((t - RING_WAKE) / (1 - RING_WAKE))));
    return { offset: t, opacity: n(opacity) };
  });
}

/** A surface's two colours. */
export interface Surface { background: string; border: string }

export interface FlightOptions {
  dir: FlightDir;
  plan: FlightPlan;
  /** The planet's state, for the ball that flies (it keeps turning on the way). */
  kind: IdleGlobeKind;
  panel: Surface;
  rings: HTMLCanvasElement | null;
  /** The layer has arrived, as the panel (`open`) or as the button (`close`): show the real one now. */
  onLand(dir: FlightDir): void;
}

export interface Flight {
  /** Where it is heading now. */
  readonly dir: FlightDir;
  /** Turns round where it is and flies back the way it came. */
  reverse(): void;
  /** Takes the layer away at once, without landing. */
  cancel(): void;
}

const LAYER = 'agent-flight';


/** Takes the last flight's layer away, its turning ball stopped. */
let clearLast: (() => void) | null = null;

/** Plays one flight on a layer of its own. There is only ever one layer: a new flight clears the last. */
export function fly(o: FlightOptions): Flight | null {
  if (typeof document === 'undefined' || typeof Element.prototype.animate !== 'function') return null;
  clearLast?.();
  for (const old of document.querySelectorAll(`.${LAYER}`)) old.remove();
  const { plan } = o;
  const layer = document.createElement('div');
  layer.className = LAYER;
  layer.setAttribute('aria-hidden', 'true');
  const shape = document.createElement('div');
  shape.className = `${LAYER}-shape`;
  shape.style.width = px(plan.panel.width);
  shape.style.height = px(plan.panel.height);
  shape.style.backgroundColor = o.panel.background;
  shape.style.borderColor = o.panel.border;
  // The ball alone, without its rings (they stay in the corner), turning as it flies.
  const orb = document.createElement('span');
  orb.className = `agent-orb is-${o.kind} ${LAYER}-orb`;
  orb.style.width = px(plan.glyph);
  orb.style.height = px(plan.glyph);
  const ball = document.createElement('canvas');
  ball.className = 'agent-globe agent-idle-globe';
  ball.setAttribute('aria-hidden', 'true');
  orb.append(ball);
  layer.append(shape, orb);
  document.body.append(layer);
  const globe = typeof IntersectionObserver === 'function' ? mountIdleGlobe(ball, { kind: o.kind, ring: false, follow: o.rings }) : null;
  const remove = () => { globe?.dispose(); layer.remove(); if (clearLast === remove) clearLast = null; };
  clearLast = remove;

  const frames = flightFrames(o.dir, plan);
  const shapeFrames = shapeKeyframes(frames, plan.panel);
  const duration = FLIGHT_MS[o.dir];
  const timing: KeyframeAnimationOptions = { duration, easing: 'linear', fill: 'both' };
  const anims = [shape.animate(shapeFrames, timing), orb.animate(orbKeyframes(frames, plan.glyph), timing)];
  const rings = o.rings?.animate(ringKeyframes(o.dir), timing);
  if (rings) anims.push(rings);

  let dir = o.dir;
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const land = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    o.onLand(dir);
    // The page's own state is there now (rings dim or full): the flight lets go of them.
    rings?.cancel();
    remove();
  };
  // Frames stop in a window out of view; the timer lands the layer regardless.
  const arm = (ms: number) => { clearTimeout(timer); timer = setTimeout(land, ms + 160); };
  anims[0]!.onfinish = land;
  arm(duration);
  return {
    get dir() { return dir; },
    reverse() {
      if (over) return;
      dir = dir === 'open' ? 'close' : 'open';
      for (const a of anims) a.reverse();
      const at = Number(anims[0]!.currentTime ?? 0);
      arm(dir === o.dir ? duration - at : at);
    },
    cancel() {
      if (over) return;
      over = true;
      clearTimeout(timer);
      rings?.cancel();
      remove();
    },
  };
}
