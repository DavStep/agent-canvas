// The app's icon: the canvas agent's planet (web/src/agent/idleGlobe.ts, sphere3d.ts), a still or
// turning frame of the pixel-dot globe and its tilted rings on a dark rounded-square tile, drawn
// to raw pixels with no browser. One drawing serves both the bundle icon (scripts/make-icon.ts:
// Finder, Launchpad, Spotlight, About) and the Dock's live icon while the app runs
// (electron/dockIcon.ts), so the planet looks the same when the app quits and macOS falls back to
// the bundle's.
//
// - The tile follows Apple's macOS icon grid: on a 1024 canvas an 824 square at 100, corners of
//   185, a soft shadow below it in the margin, lit from above (a faint rim at the top).
// - The planet's dots stay a grid of whole pixels, as on the canvas: about 34 across the planet
//   at 1024 and 512, fewer and still crisp at 256 and 128 (a dot of 2 with a gap of 1), and at
//   64 and below a smooth little planet (drawn four times larger and averaged), where dots would
//   only read as noise.
// - `tone`: the app's state as a glow on the tile behind the planet, in the state's colour; the
//   planet itself stays white in every state (dockAnimator.ts says which).
// Pure: numbers in, RGBA bytes out (planetIcon.test.ts).
import zlib from 'node:zlib';
import { BAYER, bandsFor, lattice, LEVELS, orbitAngle, pointLevel, ringCells, ringValue as ringValueAt, type RingCell } from '../web/src/agent/idleGlobe.ts';
import { AIR, RING_REACH, type RingBand } from '../web/src/agent/sphere3d.ts';

type RGB = [number, number, number];
const TAU = Math.PI * 2;

/** An OKLCH colour (as theme.css writes them) in sRGB bytes. */
export function oklch(l: number, c: number, hue: number): RGB {
  const h = (hue * Math.PI) / 180;
  const a = c * Math.cos(h), b = c * Math.sin(h);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return lin.map((x) => {
    const v = Math.max(0, Math.min(1, x));
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  }) as RGB;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as RGB;

/** The logo is white on charcoal, shaded by brightness only, no hue anywhere at rest: the ball's
    ink (--orb-ink: --foreground), the rings' a light grey a step below it so they read as their
    own body, and a neutral tile. */
const INK: RGB = [241, 241, 241];
const RING_INK: RGB = [222, 222, 222];
const WHITE: RGB = [255, 255, 255];
const TILE_TOP: RGB = [45, 45, 45];
const TILE_BOTTOM: RGB = [20, 20, 20];

/** The app's state, as the Dock shows it (dockAnimator.ts: dockTone). */
export type PlanetTone = 'idle' | 'working' | 'needs' | 'look' | 'done' | 'interrupted';
export const PLANET_TONES: readonly PlanetTone[] = ['idle', 'working', 'needs', 'look', 'done', 'interrupted'];

/** Each state's colour and how strongly it glows on the tile behind the planet, brightest behind
    the ball. The planet (ball and rings) is white in every state, shaded by brightness alone; the
    state is the glow, in theme.css's colours: --highlight at work, --orb-warning when the owner
    is needed, --status-look for something to look at, --live for finished work not seen yet,
    --interrupt-ink when cut off. At rest the plain dark tile (its faint neutral lift is the
    bundle icon's, make-icon.ts). */
export const TONE: Record<PlanetTone, { color: RGB; glow: number }> = {
  idle: { color: WHITE, glow: 0.05 },
  working: { color: oklch(0.78, 0.13, 305), glow: 0.34 },
  needs: { color: oklch(0.8, 0.16, 75), glow: 0.34 },
  look: { color: oklch(0.72, 0.15, 300), glow: 0.36 },
  done: { color: oklch(0.77, 0.16, 162), glow: 0.32 },
  interrupted: { color: oklch(0.72, 0.15, 25), glow: 0.36 },
};

// ---- the tile ----

/** Apple's grid on a 1024 canvas: the tile's half size, its centre's offset and corner radius. */
const GRID = 1024, HALF_TILE = 412, CORNER = 185;
/** The shadow below the tile: how far down, how soft, how dark (in 1024ths). */
const SHADOW_DROP = 12, SHADOW_BLUR = 22, SHADOW = 0.42;

/** Signed distance (negative inside) from (x, y) to a rounded square centred on the origin. */
export function roundedSquare(x: number, y: number, half = HALF_TILE, r = CORNER): number {
  const qx = Math.abs(x) - half + r, qy = Math.abs(y) - half + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** The tile at `size` pixels with its shadow and a glow in `tone`'s colour behind the planet:
    straight (not premultiplied) RGBA. */
export function tile(size: number, tone: PlanetTone = 'idle'): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const u = size / GRID;
  const { color, glow } = TONE[tone];
  for (let y = 0; y < size; y++) {
    const py = (y + 0.5) / u - GRID / 2;
    const t = Math.max(0, Math.min(1, (py + HALF_TILE) / (2 * HALF_TILE)));
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / u - GRID / 2;
      const d = roundedSquare(px, py);
      const cover = Math.max(0, Math.min(1, 0.5 - d * u));
      const ds = roundedSquare(px, py - SHADOW_DROP);
      const shadow = SHADOW * (ds <= 0 ? 1 : Math.exp(-2 * (ds / SHADOW_BLUR) ** 2));
      const alpha = cover + shadow * (1 - cover);
      if (alpha <= 0.002) continue;
      const i = (y * size + x) * 4;
      if (cover > 0) {
        let c = mix(TILE_TOP, TILE_BOTTOM, t);
        // The glow behind the planet, and a faint rim of light along the top edge.
        const r = Math.hypot(px, py) / (HALF_TILE * 0.95);
        const g = glow * Math.max(0, 1 - r * r) ** 2;
        c = [0, 1, 2].map((k) => Math.min(255, c[k]! + color[k]! * g)) as RGB;
        const rim = d > -7 ? (1 + d / 7) * (0.15 * (1 - t) + 0.03) : 0;
        if (rim > 0) c = mix(c, [255, 255, 255], rim);
        // Over the shadow (black) at the antialiased edge.
        for (let k = 0; k < 3; k++) out[i + k] = Math.round((c[k]! * cover) / alpha);
      }
      out[i + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

// ---- the planet ----

/** How wide the rings reach across the tile, as a share of it. */
const RING_FIT = 0.95;
/** The planet's radius within its box (idleGlobe.ts: room for the atmosphere outside the rim). */
const RADIUS = 1 / (1 + AIR);
/** Where the planet starts (idleGlobe.ts: a coast in view rather than open sea). */
export const START_ANGLE = 0.9;
const RING_DOT = 0.6;

/** The planet's box (its ball and atmosphere) in pixels on a `size` icon. */
export const planetBox = (size: number): number => ((RING_FIT * 2 * HALF_TILE * (size / GRID)) / (2 * RING_REACH.x)) * 2 / RADIUS;

/** The dot grid for a planet box `box` pixels across: about 34 dots across it, never a pitch
    under 3 (a dot of 2 and a gap of 1) while 15 or more fit; `smooth` below that, where the
    planet is drawn four times larger in single pixels and averaged down. */
export function iconPitch(box: number): { pitch: number; dot: number; smooth: boolean } {
  let pitch = Math.max(1, Math.ceil(box / 34));
  if (pitch < 3 && box / 3 >= 15) pitch = 3;
  if (pitch < 3) return { pitch: 1, dot: 1, smooth: true };
  return { pitch, dot: Math.max(1, pitch - Math.max(1, Math.round(pitch / 4))), smooth: false };
}

export interface PlanetLayout {
  size: number; pitch: number; dot: number; cells: number; offset: number; planet: number;
  bands: readonly RingBand[];
  ring: Map<number, RingCell>;
  ringList: { row: number; col: number; cell: RingCell; seed: number; rate: number }[];
  lo: number; hi: number; air: boolean;
}

/** The grid for drawing on a `size` canvas with dots `pitch` apart: where the rings cross each cell
    (that changes only with the size), and the cells the ball's box covers. */
export function planetLayout(size: number, pitch: number, dot: number): PlanetLayout {
  const planet = planetBox(size);
  const cells = Math.floor(size / pitch);
  const offset = Math.floor((size - cells * pitch) / 2);
  const bands = bandsFor(planet / pitch);
  const ring = ringCells({ cells, pitch, offset, planet }, size, bands);
  const ringList = [...ring].map(([key, cell]) => {
    const row = Math.floor(key / cells), col = key % cells;
    return { row, col, cell, seed: lattice(col, row, 7), rate: loopRate(cell) };
  });
  const reach = (planet / 2) * 1.12;
  const lo = Math.max(0, Math.floor((size / 2 - reach - offset) / pitch));
  const hi = Math.min(cells - 1, Math.ceil((size / 2 + reach - offset) / pitch));
  return { size, pitch, dot, cells, offset, planet, bands, ring, ringList, lo, hi, air: planet / pitch >= 20 };
}

/** A band's particles go round a whole number of times per turn of the ball (2 or 3, as near as
    can be to idleGlobe's orbitAngle at the band's middle), so a loop of one turn closes without a
    jump. As a factor on idleGlobe's own `turn` for a cell at `cell.r`. */
export function loopRate(cell: RingCell): number {
  const mid = (cell.band.inner + cell.band.outer) / 2;
  const whole = Math.max(1, Math.round(orbitAngle(mid, 1)));
  return whole / orbitAngle(cell.r, 1);
}

/** One frame's dots: x, y, side (pixels), level (1 to LEVELS) and 1 for a ring dot, five numbers
    each. `turn`: how far the ball has turned since START_ANGLE (radians). */
export function planetDots(layout: PlanetLayout, turn: number): Int16Array {
  const { size, pitch, dot, cells, offset, planet, bands, ring, ringList, lo, hi, air } = layout;
  const half = planet / 2;
  const angle = START_ANGLE + turn;
  const out: number[] = [];
  const put = (row: number, col: number, level: number, share: number, isRing: boolean) => {
    const side = Math.max(1, Math.round(dot * share));
    const inset = Math.floor((pitch - side) / 2);
    out.push(offset + col * pitch + inset, offset + row * pitch + inset, side, level, isRing ? 1 : 0);
  };
  const rates = new Map<number, number>();
  for (const r of ringList) rates.set(r.row * cells + r.col, r.rate);
  for (let row = lo; row <= hi; row++) {
    const cy = size / 2 - (offset + (row + 0.5) * pitch);
    for (let col = lo; col <= hi; col++) {
      const cx = offset + (col + 0.5) * pitch - size / 2;
      const key = row * cells + col;
      const cell = ring.get(key);
      const r = cell ? { cell, value: ringValueAt(cell, turn * rates.get(key)!, lattice(col, row, 7)) } : null;
      const p = pointLevel(cx / half, cy / half, angle, 1, BAYER[(row & 3) * 4 + (col & 3)]!, r, air, bands);
      if (p.level > 0) put(row, col, p.level, p.size, p.ring);
    }
  }
  for (const { row, col, cell, seed, rate } of ringList) {
    if (row >= lo && row <= hi && col >= lo && col <= hi) continue;
    const level = Math.min(LEVELS, Math.round(ringValueAt(cell, turn * rate, seed) * LEVELS + BAYER[(row & 3) * 4 + (col & 3)]! * 0.5));
    if (level > 0) put(row, col, level, RING_DOT, true);
  }
  return Int16Array.from(out);
}

/** How much each dot's grey step is lifted (an exponent under 1). */
const LIFT_BALL = 0.62, LIFT_RING = 0.72;
/** The tile with one frame's dots on it, white whatever the state: straight RGBA, a new buffer. */
export function compose(size: number, background: Uint8Array, dots: Int16Array): Uint8Array {
  const out = new Uint8Array(background);
  const inks = [INK, RING_INK];
  for (let d = 0; d < dots.length; d += 5) {
    const isRing = dots[d + 4]!;
    const x0 = dots[d]!, y0 = dots[d + 1]!, side = dots[d + 2]!, ink = inks[isRing]!;
    // Lifted from the canvas's straight steps, so the night side and the far rings still read on a
    // small tile seen from across the screen.
    const a = (dots[d + 3]! / LEVELS) ** (isRing ? LIFT_RING : LIFT_BALL);
    for (let y = Math.max(0, y0); y < Math.min(size, y0 + side); y++) {
      for (let x = Math.max(0, x0); x < Math.min(size, x0 + side); x++) {
        const i = (y * size + x) * 4;
        for (let k = 0; k < 3; k++) out[i + k] = Math.round(out[i + k]! * (1 - a) + ink[k]! * a);
      }
    }
  }
  return out;
}

/** `rgba` (`size` × factor square) averaged down by `factor` each way, by coverage. */
export function downsample(rgba: Uint8Array, size: number, factor: number): Uint8Array {
  const big = size * factor;
  const out = new Uint8Array(size * size * 4);
  const n = factor * factor;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < factor; j++) {
        for (let i = 0; i < factor; i++) {
          const k = ((y * factor + j) * big + x * factor + i) * 4;
          const w = rgba[k + 3]!;
          r += rgba[k]! * w; g += rgba[k + 1]! * w; b += rgba[k + 2]! * w; a += w;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

const SMOOTH = 4;

/** The icon at `size` pixels, straight RGBA: the planet turned `turn` radians from its start. */
export function planetIcon(size: number, { turn = 0, tone = 'idle' as PlanetTone } = {}): Uint8Array {
  const grid = iconPitch(planetBox(size));
  const drawn = grid.smooth ? size * SMOOTH : size;
  const layout = planetLayout(drawn, grid.pitch, grid.dot);
  const image = compose(drawn, tile(drawn, tone), planetDots(layout, turn));
  return grid.smooth ? downsample(image, size, SMOOTH) : image;
}

/**
 * The Dock's loop: `count` frames of one whole turn of the ball at `size` pixels (its rings go round
 * a whole number of times in it too, loopRate), so it repeats without a jump. The dots are worked
 * out once, on first use of each frame; a tone's images are drawn from them, one tile each.
 */
export class PlanetLoop {
  readonly grid: ReturnType<typeof iconPitch>;
  private readonly layout: PlanetLayout;
  private readonly dots: (Int16Array | undefined)[];
  private readonly tiles = new Map<PlanetTone, Uint8Array>();
  readonly drawn: number;

  constructor(readonly size: number, readonly count: number) {
    this.grid = iconPitch(planetBox(size));
    this.drawn = this.grid.smooth ? size * SMOOTH : size;
    this.layout = planetLayout(this.drawn, this.grid.pitch, this.grid.dot);
    this.dots = new Array(count);
  }

  /** The ball's turn at frame `i`. */
  turnAt(i: number): number { return (TAU * (((i % this.count) + this.count) % this.count)) / this.count; }

  dotsAt(i: number): Int16Array {
    const k = ((i % this.count) + this.count) % this.count;
    return (this.dots[k] ??= planetDots(this.layout, this.turnAt(k)));
  }

  private tileOf(tone: PlanetTone): Uint8Array {
    let bg = this.tiles.get(tone);
    if (!bg) { bg = tile(this.drawn, tone); this.tiles.set(tone, bg); }
    return bg;
  }

  /** Frame `i` in `tone`, straight RGBA at `size`. `fade`: part way (`t`, 0 to 1) from `from`'s
      glow to `tone`'s: the two cached tiles mixed under the same cached dots. */
  frame(i: number, tone: PlanetTone, fade?: { from: PlanetTone; t: number }): Uint8Array {
    let bg = this.tileOf(tone);
    if (fade && fade.from !== tone && fade.t < 1) {
      const a = this.tileOf(fade.from), t = Math.max(0, fade.t);
      const mixed = new Uint8Array(bg.length);
      for (let k = 0; k < bg.length; k++) mixed[k] = Math.round(a[k]! + (bg[k]! - a[k]!) * t);
      bg = mixed;
    }
    const image = compose(this.drawn, bg, this.dotsAt(i));
    return this.grid.smooth ? downsample(image, this.size, SMOOTH) : image;
  }
}

/** `rgba` (`size` square) as a PNG file. `level`: zlib's, 1 fast to 9 small. */
export function png(size: number, rgba: Uint8Array, level = 9): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
