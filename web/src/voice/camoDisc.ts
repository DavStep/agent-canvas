// The call's avatar: the canvas agent as a ball of four-tone camouflage on a grid of square
// pixels, white and greys on the dark panel, like a small planet on an LED panel. The ball reads as
// one (agent/sphere3d.ts): seen in perspective, lit from the upper left with a soft terminator, its
// dots dimmer, smaller and squashed toward the rim, a faint atmosphere on the lit rim, and the
// pattern wrapped round it turning steadily about a leaning axis. It slowly reshapes while
// connecting or listening, its tones roll while the agent speaks, and while it works orange drops
// land on it, each spreading a ring. Reduced motion draws one still frame, still lit and shaded.
// It draws at most 30 frames a second, and not at all while it cannot be seen.
//
// Adapted from voicestage by snek-git, used with permission (web/js/avatar/camo.js, itself a
// port of axolotl's voiceCamo.ts and VoiceGrid.tsx). See NOTICE.
import { atmosphere, AIR, bodyPoint, dotShape, project, shade } from '../agent/sphere3d.ts';
import type { GlobeMood } from './letterGlobe.ts';

const TILE = 64;
const TONE_FROM = [0.28, 0.55, 0.8] as const;
const REFERENCE_SEED = 48;
const smooth = (t: number) => t * t * (3 - 2 * t);

type Field = (x: number, y: number) => number;

/** Smooth noise at three scales, a coarser pair for the blotches, and a little grain, all from one seed. */
function camoLayers(seedIn: number): { fields: Field[]; grain: Float32Array } {
  let seed = seedIn >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const field = (lattice: number): Field => {
    const grid = Array.from({ length: lattice * lattice }, rnd);
    const value = (i: number, j: number) => grid[(((j % lattice) + lattice) % lattice) * lattice + (((i % lattice) + lattice) % lattice)]!;
    return (x, y) => {
      const fx = (x / TILE) * lattice;
      const fy = (y / TILE) * lattice;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = smooth(fx - x0);
      const ty = smooth(fy - y0);
      const top = value(x0, y0) + (value(x0 + 1, y0) - value(x0, y0)) * tx;
      const bottom = value(x0, y0 + 1) + (value(x0 + 1, y0 + 1) - value(x0, y0 + 1)) * tx;
      return top + (bottom - top) * ty;
    };
  };
  const fields = [field(4), field(8), field(16), field(4), field(8)];
  const grain = Float32Array.from({ length: TILE * TILE }, () => (rnd() - 0.5) * 0.12);
  return { fields, grain };
}

const LAYER_WEIGHT = [0.75, 0.75 * 0.55, 0.75 * 0.3, 0.45, 0.45 * 0.5];
// Every layer slides its own way, so shapes swell, split and merge instead of travelling across.
const LAYER_FLOW: [number, number][] = [[0.5, 0.2], [-0.35, 0.4], [0.25, -0.5], [-0.2, -0.3], [0.4, 0.15]];

/** Each cell's place among all cells by height, 0 to 1, so every tone covers a fixed share. */
function toRank(values: Float32Array): Float32Array {
  const order = Array.from(values.keys()).sort((a, b) => values[a]! - values[b]!);
  const rank = new Float32Array(values.length);
  order.forEach((cell, place) => { rank[cell] = place / values.length; });
  return rank;
}

function createCamoFlow(): (t: number) => Float32Array {
  const { fields, grain } = camoLayers(REFERENCE_SEED);
  const heights = new Float32Array(TILE * TILE);
  return (t) => {
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        let height = grain[y * TILE + x]!;
        for (let k = 0; k < fields.length; k++) height += LAYER_WEIGHT[k]! * fields[k]!(x + LAYER_FLOW[k]![0] * t, y + LAYER_FLOW[k]![1] * t);
        heights[y * TILE + x] = height;
      }
    return toRank(heights);
  };
}

const toneOf = (rank: number) => (rank < TONE_FROM[0] ? 0 : rank < TONE_FROM[1] ? 1 : rank < TONE_FROM[2] ? 2 : 3);
const RIPPLE_WIDTH = 4;

function rankAt(ranks: Float32Array, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const cell = (i: number, j: number) => ranks[(((j % TILE) + TILE) % TILE) * TILE + (((i % TILE) + TILE) % TILE)]!;
  const top = cell(x0, y0) + (cell(x0 + 1, y0) - cell(x0, y0)) * tx;
  const bottom = cell(x0, y0 + 1) + (cell(x0 + 1, y0 + 1) - cell(x0, y0 + 1)) * tx;
  return top + (bottom - top) * ty;
}

interface Ring { i: number; j: number; radius: number }
interface View { turn: number; roll: number; rings: Ring[] }

/** A dot of the disc: its cell, its size as shares of a whole dot (`w`, `h`), how lit it is
    (`shade`), and the point of the ball it shows before any turn (`lon`, `lat`). `air` dots are the
    faint atmosphere just outside the rim, `shade` their whole brightness. */
export interface DiscCell { i: number; j: number; w: number; h: number; shade: number; lon: number; lat: number; air: boolean }

/** The dots of a disc `size` cells across, seen as a ball (agent/sphere3d.ts). Worked out once:
    the light and the camera hold still while the pattern turns under them. */
export function discLayout(size: number): DiscCell[] {
  const centre = (size - 1) / 2;
  const radius = size / 2;
  const reach = Math.ceil(radius * AIR) + 1;
  const out: DiscCell[] = [];
  for (let j = -reach; j < size + reach; j++) {
    for (let i = -reach; i < size + reach; i++) {
      const sx = (i - centre) / radius;
      const sy = -(j - centre) / radius;
      if (Math.hypot(i - centre, j - centre) <= radius) {
        // A dot centred right on the rim is drawn as just inside it.
        const r = Math.hypot(sx, sy);
        const pull = r > 0.9999 ? 0.9999 / r : 1;
        const hit = project(sx * pull, sy * pull);
        if (!hit) continue;
        const shape = dotShape(sx, sy, hit);
        const p = bodyPoint(hit.n, 0);
        out.push({ i, j, w: shape.w, h: shape.h, shade: shade(hit), lon: Math.atan2(p[0], p[2]), lat: Math.asin(Math.max(-1, Math.min(1, p[1]))), air: false });
      } else {
        const air = atmosphere(sx, sy);
        if (air > 0.02) out.push({ i, j, w: 0.55, h: 0.55, shade: air, lon: 0, lat: 0, air: true });
      }
    }
  }
  return out;
}

/** Tile pixels per radian round the ball: a full turn is exactly two tiles, so the pattern has no
    seam, and the face shows most of a tile (its light and dark blotches, as in voicestage). */
const PER_RADIAN = (2 * TILE) / (Math.PI * 2);

/** The tone of a dot, with the tile wrapped round the ball and turned by `view.turn` tile pixels. */
function camoTone(ranks: Float32Array, cell: DiscCell, view: View): number {
  const rank = rankAt(ranks, cell.lon * PER_RADIAN + view.turn, -cell.lat * PER_RADIAN + TILE / 2);
  const tone = toneOf((rank + 1 - view.roll) % 1);
  const onRing = view.rings.some((ring) => {
    const from = Math.hypot(cell.i - ring.i, cell.j - ring.j);
    return from <= ring.radius && from > ring.radius - RIPPLE_WIDTH;
  });
  return onRing ? Math.min(3, tone + 1) : tone;
}

/** Cells across the full disc (voicestage's 25); the globe button draws a coarser one. */
export const DISC_CELLS = 25;
const PITCH = 16;
const DOT = 10;
const INSET = 3;
// The four tones, as shares of the text colour so they follow the theme.
const TONE_OPACITY = [0, 0.22, 0.54, 1];
const FADE_S = 0.5;
const REDRAW_FROM = 0.004;
const MORPH_STEP_S = 1 / 12;
/** Tile pixels a second the ball turns: once in about 50 s, steadily, whatever the call is doing. */
const TURN_SPEED = 2.6;
/** The pattern reshapes this much slower than it used to, so it reads as a surface turning, not churning. */
const MORPH_RATE = 0.4;
// Each call picks up the pattern somewhere new, so no two open on the same shapes.
const START_WITHIN_S = 600;
const ROLL_LOOP_S = 16;
const ROLL_QUIET = 0.35;
const BURST_DROPS: [number, number] = [3, 6];
const BURST_GAP_S: [number, number] = [0.18, 0.4];
const DROPS_AT_LEAST = 2;
const BURST_PAUSE_S: [number, number] = [1.3, 2.1];
const RIPPLE_OUT_S = 2.5;
const DROP_HOLD_S = 0.9;
const DROP_FADE_S = 0.4;
const DROP_POOL = BURST_DROPS[1] * 2;
const FRAME_MS = 1000 / 30;

const between = ([low, high]: [number, number]) => low + Math.random() * (high - low);
const countBetween = ([low, high]: [number, number]) => low + Math.floor(Math.random() * (high - low + 1));

/** What the disc does for each mood of the call: voicestage's idle, speaking and processing. */
export type DiscState = 'idle' | 'speaking' | 'processing';
export const discState = (m: GlobeMood): DiscState => (m === 'speaking' ? 'speaking' : m === 'thinking' || m === 'acting' ? 'processing' : 'idle');

/** How loud the agent sounds, 0 to 1. The page does not get the voice's sound, so its tones roll
    on the rhythm of speech instead (voicestage meters the stream; with none, it rolls quietly). */
const voiceLevel = (t: number) => Math.max(0, 0.35 + 0.25 * Math.sin(t * 2.1) + 0.15 * Math.sin(t * 5.3 + 1) + 0.1 * Math.sin(t * 9.7 + 2));

export interface DiscHandle { setMood(m: GlobeMood): void; stop(): void }

/** Mounts the disc in `host`, which sets its size. `cells` across: 25, or fewer for a small one. */
export function mountCamo(host: HTMLElement, { cells: size = DISC_CELLS }: { cells?: number } = {}): DiscHandle {
  const centre = (size - 1) / 2;
  // Drawn small (the globe button's disc), a dot is a pixel or two: it keeps most of its size so it
  // stays crisp, the atmosphere is left out, and the night side keeps a little more light, so
  // the ball still has its whole round shape.
  const dotPx = ((host.clientWidth || 160) / size) * (DOT / PITCH);
  const small = dotPx < 3;
  const least = Math.min(0.9, 1.4 / Math.max(0.5, dotPx));
  const CELLS = discLayout(size).filter((c) => !(small && c.air))
    .map((c) => (c.air ? c : { ...c, w: Math.max(least, c.w), h: Math.max(least, c.h), shade: small ? 0.22 + 0.78 * c.shade : c.shade }));
  const dropWithin = size / 2 - 4 * (size / DISC_CELLS);
  const rippleReach = size / 2 + 6 * (size / DISC_CELLS);
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size * PITCH} ${size * PITCH}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('camo-disc');
  // The atmosphere's dots sit just outside the disc's box.
  svg.style.overflow = 'visible';
  const rect = (cls: string) => {
    const r = document.createElementNS(svgNs, 'rect');
    r.setAttribute('width', String(DOT));
    r.setAttribute('height', String(DOT));
    r.setAttribute('rx', '1');
    r.setAttribute('class', cls);
    r.style.opacity = '0';
    return r;
  };
  const dots = CELLS.map(({ i, j, w, h }) => {
    const r = rect('camo-dot');
    // Smaller and squashed toward the rim, each dot still centred in its cell.
    const width = DOT * w, height = DOT * h;
    r.setAttribute('width', width.toFixed(2));
    r.setAttribute('height', height.toFixed(2));
    r.setAttribute('x', (i * PITCH + (PITCH - width) / 2).toFixed(2));
    r.setAttribute('y', (j * PITCH + (PITCH - height) / 2).toFixed(2));
    svg.append(r);
    return r;
  });
  const drops = Array.from({ length: DROP_POOL }, () => {
    const r = rect('camo-drop');
    svg.append(r);
    return r;
  });
  host.append(svg);

  const landingCell = () => {
    const angle = Math.random() * Math.PI * 2;
    const out = Math.sqrt(Math.random()) * dropWithin;
    return { i: Math.round(centre + Math.cos(angle) * out), j: Math.round(centre + Math.sin(angle) * out) };
  };

  let state: DiscState = 'idle';
  const morphAt = createCamoFlow();
  const startAt = Math.random() * START_WITHIN_S;
  let ranks = morphAt(startAt);
  const bright = new Float32Array(dots.length);
  const drawn = new Float32Array(dots.length).fill(-1);
  const paint = (view: View, share: number) =>
    CELLS.forEach((cell, k) => {
      const target = cell.air ? cell.shade : TONE_OPACITY[camoTone(ranks, cell, view)]! * cell.shade;
      bright[k] = bright[k]! + (target - bright[k]!) * share;
      if (Math.abs(bright[k]! - drawn[k]!) < REDRAW_FROM) return;
      drawn[k] = bright[k]!;
      dots[k]!.style.opacity = bright[k]!.toFixed(3);
    });

  let frame = 0;
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) paint({ turn: startAt * TURN_SPEED, roll: 0, rings: [] }, 1);
  else {
    let waited = startAt;
    let morphed = startAt;
    let turned = startAt;
    let roll = 0;
    let spoken = 0;
    let droplets: { i: number; j: number; age: number; slot: number }[] = [];
    let untilDrop = 0;
    let leftInBurst = countBetween(BURST_DROPS);
    let landed = 0;
    let wasWorking = false;
    let nextSlot = 0;
    let first = true;
    let last = performance.now();
    let drewAt = -Infinity;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - drewAt < FRAME_MS - 4) return;
      drewAt = now;
      // Hidden (window, panel or tab away), it stops and carries on from the same moment.
      if (document.hidden || !host.isConnected || host.offsetParent === null) { last = now; return; }
      const step = Math.min(0.1, (now - last) / 1000);
      last = now;
      turned += step;
      if (state === 'idle') waited += step * MORPH_RATE;
      if (waited - morphed >= MORPH_STEP_S * MORPH_RATE) {
        morphed = waited;
        ranks = morphAt(waited);
      }
      if (state === 'speaking') {
        spoken += step;
        roll = (roll + (step * (ROLL_QUIET + voiceLevel(spoken))) / ROLL_LOOP_S) % 1;
      }
      droplets = droplets.map((d) => ({ ...d, age: d.age + step })).filter((d) => d.age < RIPPLE_OUT_S);
      const working = state === 'processing';
      if (working && !wasWorking) {
        landed = 0;
        untilDrop = 0;
        leftInBurst = countBetween(BURST_DROPS);
      }
      wasWorking = working;
      // Work that ended almost at once is still owed its second drop: one alone reads as a glitch.
      const landing = working || (landed > 0 && landed < DROPS_AT_LEAST);
      untilDrop = landing ? untilDrop - step : 0;
      if (landing && untilDrop <= 0) {
        landed += 1;
        leftInBurst -= 1;
        if (leftInBurst > 0) untilDrop = between(BURST_GAP_S);
        else {
          leftInBurst = countBetween(BURST_DROPS);
          untilDrop = between(BURST_PAUSE_S);
        }
        const slot = nextSlot;
        nextSlot = (nextSlot + 1) % DROP_POOL;
        const cell = landingCell();
        drops[slot]!.setAttribute('x', String(cell.i * PITCH + INSET));
        drops[slot]!.setAttribute('y', String(cell.j * PITCH + INSET));
        droplets.push({ ...cell, age: 0, slot });
      }
      const rings = droplets.map((d) => ({ i: d.i, j: d.j, radius: (d.age / RIPPLE_OUT_S) * rippleReach }));
      paint({ turn: turned * TURN_SPEED, roll, rings }, first ? 1 : 1 - Math.exp(-step / FADE_S));
      first = false;
      drops.forEach((cell, slot) => {
        const d = droplets.find((x) => x.slot === slot);
        cell.style.opacity = d ? Math.max(0, Math.min(1, 1 - (d.age - DROP_HOLD_S) / DROP_FADE_S)).toFixed(3) : '0';
      });
    };
    frame = requestAnimationFrame(draw);
  }

  return {
    setMood: (m) => { state = discState(m); },
    stop: () => {
      cancelAnimationFrame(frame);
      svg.remove();
    },
  };
}
