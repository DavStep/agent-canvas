// The canvas agent's planet becoming its panel, and the panel becoming the planet again. Only the
// ball flies: its rings stay in the corner, dimmed, an empty socket still turning, until it comes
// home. One layer over the page carries it (a shared element, FLIP: both ends are measured once,
// then only the layer moves): the ball, still turning, leaves on a bowed path, stretching along
// its way, and blooms into a surface that grows and squares off into the panel, the ball ending
// as the mark beside the panel's title. Closing, the panel gathers into the ball, which flies home
// with momentum, runs a few pixels past its socket, springs back and wobbles as it settles. The
// frames are plain numbers (tested); `fly` plays them. See docs/motion.md.
import { mountIdleGlobe, type IdleGlobeKind } from './idleGlobe.ts';

export interface Box { x: number; y: number; width: number; height: number }
export type FlightDir = 'open' | 'close';

/** How long each way takes. Home is the longer of the two only by its landing: the trip itself
    (to `DOCK`) is shorter than the way out, as every exit is, and the rest is the settle. */
export const FLIGHT_MS: Record<FlightDir, number> = { open: 460, close: 500 };
/** Closing, the share of the time at which the ball reaches its socket; after it, the landing. */
export const DOCK = 0.68;
/** How far past its socket the ball runs on landing, at most, in CSS pixels (then springs back). */
const OVERSHOOT_PX = 14;
/** The landing's squash: how much flatter than round the ball is at its most, along its way in. */
const SQUASH = 0.32;
/** In flight the ball stretches along its way, by this much per pixel a millisecond, up to `STRETCH_MAX`. */
const STRETCH_PER_SPEED = 0.05;
const STRETCH_MAX = 0.2;
/** How fast the ball is still going when it reaches its socket, against the trip's average. */
const ARRIVAL_SPEED = 1.3;
/** The socket's rings while the ball is away (as `.agent-orb.is-socket` in motion.css). */
export const SOCKET_OPACITY = 0.36;
/** Closing, when the rings start to wake for the ball coming in: they are full by contact (`DOCK`). */
export const RING_WAKE = 0.6;
/** Opening, by when the rings have dimmed: as the ball clears them. */
export const RING_LIFT = 0.3;
/** How much the rings swell with the landing's squash, at most (a share of their size). */
const RING_SWELL = 0.1;
/** The dock's ripple at its brightest, at contact: a small flash, not an outline. */
const RIPPLE_PEAK = 0.55;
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
/** After landing as the panel the orb stays this long, over the real mark fading in beneath it. */
const ORB_HOLD_MS = 240;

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
/** From rest to the end, arriving still moving (at `v1` times the average speed). */
const arrive = (t: number, v1: number): number => -2 * t * t * t + 3 * t * t + v1 * (t * t * t - t * t);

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
 * (1); `grow` how far the surface is from the button's size to the panel's. Below 0 it is smaller
 * than the button: the squeeze of landing.
 */
export function frameAt(plan: FlightPlan, travel: number, grow: number, offset = 0): FlightFrame {
  const a = centre(plan.orb);
  const b = centre(plan.panel);
  const c = bow(a, b);
  // A little before the start is a little past the button, along the way in: the landing's run-on.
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

/** The landing, `u` 0 to 1 through it: how far past the socket the ball is (a share of
    `OVERSHOOT_PX`; it runs on, springs back a touch short, and comes to rest), and how flattened
    along its way in (it squashes as it lands, rebounds a little long, and settles round). */
export function settle(u: number): { run: number; squash: number } {
  const t = clamp01(u);
  return {
    run: Math.sin(2 * Math.PI * t) * (1 - t) * (1 - t),
    squash: Math.sin(3 * Math.PI * t) * Math.exp(-3 * t) * (1 - t),
  };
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

/**
 * Every frame of one flight. Opening, the ball leaves quickly, drawn out along its way, and is
 * nearly there before it grows much, then blooms into the panel and settles. Closing, the panel
 * gathers into the ball first, which flies home still moving, runs a few pixels past its socket,
 * squashing, springs back and wobbles round again.
 */
export function flightFrames(dir: FlightDir, plan: FlightPlan, samples = SAMPLES): FlightFrame[] {
  const frames: FlightFrame[] = [];
  if (dir === 'open') {
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      frames.push(frameAt(plan, outCubic(t), inOutCubic(Math.pow(t, 0.9)), t));
    }
    stretchBySpeed(frames, FLIGHT_MS.open);
    return frames;
  }
  // The way in, at the socket: from the path's control point towards the button.
  const a = centre(plan.orb);
  const c = bow(a, centre(plan.panel));
  const len = Math.hypot(a.x - c.x, a.y - c.y) || 1;
  const way = { x: (a.x - c.x) / len, y: (a.y - c.y) / len };
  const wayAngle = (Math.atan2(way.y, way.x) * 180) / Math.PI;
  const landing: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const trip = clamp01(t / DOCK);
    const f = frameAt(plan, 1 - arrive(clamp01((t - 0.05) / (DOCK - 0.05)), ARRIVAL_SPEED), 1 - smooth(Math.pow(trip, HOLD)), t);
    if (t > DOCK) {
      const { run, squash } = settle((t - DOCK) / (1 - DOCK));
      const dx = way.x * run * OVERSHOOT_PX;
      const dy = way.y * run * OVERSHOOT_PX;
      f.box = { ...f.box, x: f.box.x + dx, y: f.box.y + dy };
      f.orb.x += dx;
      f.orb.y += dy;
      landing.push(-squash * SQUASH);
    }
    frames.push(f);
  }
  stretchBySpeed(frames, FLIGHT_MS.close);
  // Landed, the ball's shape is the landing's, along the way it came in.
  const first = frames.length - landing.length;
  landing.forEach((s, i) => {
    const f = frames[first + i]!;
    f.orb.stretch = s;
    f.orb.angle = wayAngle + Math.round((frames[first - 1]!.orb.angle - wayAngle) / 180) * 180;
  });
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

/**
 * The corner's rings through the flight, on the flight's own timeline (so they keep pace with the
 * ball, turn round with it, and end with it). Opening, they dim to the socket's opacity as the ball
 * lifts off. Closing, they hold dim, wake from `RING_WAKE`, are full at contact (`DOCK`), and swell
 * a touch with the landing's squash, settling with it.
 */
export function ringKeyframes(dir: FlightDir, samples = SAMPLES): Keyframe[] {
  const out: Keyframe[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    let opacity: number;
    let swell = 0;
    if (dir === 'open') opacity = lerp(1, SOCKET_OPACITY, smooth(clamp01(t / RING_LIFT)));
    else {
      opacity = lerp(SOCKET_OPACITY, 1, smooth(clamp01((t - RING_WAKE) / (DOCK - RING_WAKE))));
      if (t > DOCK && i < samples) swell = Math.abs(settle((t - DOCK) / (1 - DOCK)).squash) * RING_SWELL;
    }
    out.push({ offset: t, opacity: n(opacity), transform: `scale(${n(1 + swell)})` });
  }
  return out;
}

/** The dock's ripple: nothing until the ball touches its socket (`DOCK`), then a ring of light that
    runs out from it and fades over the landing, so it decays with the wobble. Closing only. */
export function rippleKeyframes(samples = SAMPLES): Keyframe[] {
  const out: Keyframe[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const u = (t - DOCK) / (1 - DOCK);
    out.push(u < 0
      ? { offset: t, opacity: '0', transform: 'scale(0.92)' }
      : { offset: t, opacity: n(RIPPLE_PEAK * Math.pow(1 - u, 1.5)), transform: `scale(${n(0.92 + 0.63 * outCubic(u))})` });
  }
  // Exactly at contact it is there at once.
  const at = out.findIndex((k) => Number(k.offset) >= DOCK);
  out.splice(at, 0, { offset: DOCK, opacity: n(RIPPLE_PEAK), transform: 'scale(0.92)' });
  return out;
}

/** A surface's two colours. */
export interface Surface { background: string; border: string }

export interface FlightOptions {
  dir: FlightDir;
  plan: FlightPlan;
  /** The planet's state, for the ball that flies (it keeps turning on the way). */
  kind: IdleGlobeKind;
  panel: Surface;
  /** The corner's rings (the button's globe canvas) and the button, where the dock's ripple runs:
      both move on the flight's timeline. */
  socket?: { rings: HTMLElement | null; host: HTMLElement | null };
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
  const globe = typeof IntersectionObserver === 'function' ? mountIdleGlobe(ball, { kind: o.kind, ring: false }) : null;
  const remove = () => { globe?.dispose(); layer.remove(); if (clearLast === remove) clearLast = null; };
  clearLast = remove;

  const frames = flightFrames(o.dir, plan);
  const shapeFrames = shapeKeyframes(frames, plan.panel);
  const duration = FLIGHT_MS[o.dir];
  const timing: KeyframeAnimationOptions = { duration, easing: 'linear', fill: 'both' };
  const anims = [shape.animate(shapeFrames, timing), orb.animate(orbKeyframes(frames, plan.glyph), timing)];
  // The rings in the corner, and on the way home the dock's ripple, run on the same clock.
  const rings = o.socket?.rings?.animate(ringKeyframes(o.dir), timing) ?? null;
  let ripple: HTMLElement | null = null;
  if (o.dir === 'close' && o.socket?.host) {
    ripple = document.createElement('span');
    ripple.className = 'agent-dock-ripple';
    ripple.setAttribute('aria-hidden', 'true');
    ripple.style.width = px(plan.glyph);
    ripple.style.height = px(plan.glyph);
    o.socket.host.append(ripple);
    anims.push(ripple.animate(rippleKeyframes(), timing));
  }
  if (rings) anims.push(rings);
  const endSocket = () => { rings?.cancel(); ripple?.remove(); };

  let dir = o.dir;
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const land = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    o.onLand(dir);
    // The page's own state is there now (rings dim or full): the flight lets go of them.
    endSocket();
    // As the panel, the orb waits on the mark until the panel's own has faded in under it.
    if (dir === 'open' && plan.mark !== null) {
      shape.remove();
      setTimeout(remove, ORB_HOLD_MS);
    } else {
      remove();
    }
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
      endSocket();
      remove();
    },
  };
}
