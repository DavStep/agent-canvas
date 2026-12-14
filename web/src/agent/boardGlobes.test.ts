// The board's globes: which picture a globe gets for its size on the screen (and that it is kept
// past an edge), that the picture is the idle globe's own, and the field's economy: one clock, one
// loop and one picture a frame however many globes there are, nothing at all while none turns, and
// the turn carrying on through a zoom.
import { describe, expect, it } from 'vitest';
import { boardGrid, DETAIL_FROM, DRIFT, drawDot, drawFace, drifted, faceFor, GlobeField, MAX_RASTER, rasterFor, SETTLE_MS, SIMPLE_FROM, snapOffset, SPIN_FPS, steppedRaster, tierFor, TIER_SLACK, type Ctx, type FieldEnv, type GlobeCanvas, type GlobeTier } from './boardGlobes.ts';
import { turnRate } from './idleGlobe.ts';
import { crispBall, globeCells, LEVELS, pointLevel, START_ANGLE } from '../../../shared/planet.ts';

const TAU = Math.PI * 2;

// ---- stand-ins for the page ----

interface FakeCanvas extends GlobeCanvas {
  /** Every drawImage: what was copied, and how strongly. */
  draws: { from: unknown; alpha: number; op: string }[];
  /** Every square filled: x, y, side and its grey step. */
  squares: [number, number, number, number][];
  arcs: number;
}

function fakeCanvas(): FakeCanvas {
  const pending: [number, number, number][] = [];
  const canvas: FakeCanvas = {
    width: 0, height: 0, draws: [], squares: [], arcs: 0,
    getContext: () => ctx as unknown as Ctx,
  };
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
    clearRect() { canvas.squares = []; },
    drawImage(from: unknown) { canvas.draws.push({ from, alpha: ctx.globalAlpha, op: ctx.globalCompositeOperation }); },
    beginPath() { pending.length = 0; },
    rect(x: number, y: number, w: number) { pending.push([x, y, w]); },
    arc() { canvas.arcs++; },
    fill() { for (const [x, y, w] of pending) canvas.squares.push([x, y, w, Math.round(ctx.globalAlpha * LEVELS)]); pending.length = 0; },
    fillRect() {},
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return canvas;
}

/** A page with its own clock: frames come 60 times a second while `advance` runs. */
function world(ratio = 2) {
  let t = 1000, id = 0;
  const frames = new Map<number, (now: number) => void>();
  const timers = new Map<number, { at: number; run(): void }>();
  const surfaces: FakeCanvas[] = [];
  const state = { ratio, most: 0 };
  const env: FieldEnv = {
    now: () => t,
    frame: (run) => { frames.set(++id, run); state.most = Math.max(state.most, frames.size); return id; },
    cancelFrame: (i) => { frames.delete(i); },
    later: (run, ms) => { timers.set(++id, { at: t + ms, run }); return id; },
    cancelLater: (i) => { timers.delete(i); },
    ratio: () => state.ratio,
    surface: () => { const c = fakeCanvas(); surfaces.push(c); return c; },
  };
  const step = () => {
    for (const [i, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (timer.at <= t && timers.delete(i)) timer.run();
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) run(t);
  };
  const advance = (ms: number) => { const end = t + ms; while (t < end) { t = Math.min(end, t + 1000 / 60); step(); } };
  const field = new GlobeField(env);
  const add = (css = 58, board = true) => { const canvas = fakeCanvas(); return { canvas, globe: field.add(canvas, { css, board, ink: 'white' }) }; };
  return { env, field, add, advance, frames, timers, surfaces, state, now: () => t };
}

// ---- which picture ----

describe('tierFor', () => {
  it('picks the picture from the size on the screen', () => {
    expect(tierFor(116)).toBe('detail');
    expect(tierFor(58)).toBe('detail');
    expect(tierFor(DETAIL_FROM)).toBe('detail');
    expect(tierFor(DETAIL_FROM - 0.1)).toBe('simple');
    expect(tierFor(SIMPLE_FROM)).toBe('simple');
    expect(tierFor(SIMPLE_FROM - 0.1)).toBe('dot');
    expect(tierFor(17.4)).toBe('dot');
  });

  it('keeps the picture it has until the size is well past the edge', () => {
    // Shrinking out of detail: kept down to the slack, then simple.
    expect(tierFor(DETAIL_FROM - 1, 'detail')).toBe('detail');
    expect(tierFor(DETAIL_FROM - TIER_SLACK - 0.1, 'detail')).toBe('simple');
    // Growing back: simple until the slack above the edge.
    expect(tierFor(DETAIL_FROM + 1, 'simple')).toBe('simple');
    expect(tierFor(DETAIL_FROM + TIER_SLACK, 'simple')).toBe('detail');
    expect(tierFor(SIMPLE_FROM - 1, 'simple')).toBe('simple');
    expect(tierFor(SIMPLE_FROM - TIER_SLACK - 0.1, 'simple')).toBe('dot');
    expect(tierFor(SIMPLE_FROM + 1, 'dot')).toBe('dot');
    expect(tierFor(SIMPLE_FROM + TIER_SLACK, 'dot')).toBe('simple');
    // A leap across both edges lands where the size says.
    expect(tierFor(100, 'dot')).toBe('detail');
    expect(tierFor(10, 'detail')).toBe('dot');
  });

  it('does not flip between two pictures while the size hovers on an edge', () => {
    for (const edge of [DETAIL_FROM, SIMPLE_FROM]) {
      for (const start of ['dot', 'simple', 'detail'] as GlobeTier[]) {
        let tier = tierFor(edge, start), changes = 0;
        for (let i = 0; i < 200; i++) {
          const next = tierFor(edge + Math.sin(i * 1.7) * (TIER_SLACK - 0.05), tier);
          if (next !== tier) changes++;
          tier = next;
        }
        expect(changes).toBe(0);
      }
    }
  });
});

describe('the picture\'s size', () => {
  it('is the size on the screen in device pixels, within bounds', () => {
    expect(rasterFor(58, 2)).toBe(116);
    expect(rasterFor(58 * 0.5, 2)).toBe(58);
    expect(rasterFor(58 * 2, 2)).toBe(232);
    expect(rasterFor(58, 1)).toBe(58);
    expect(rasterFor(400, 3)).toBe(MAX_RASTER);
    expect(rasterFor(1, 1)).toBe(8);
  });

  it('is only cut again mid-zoom once it has drifted far, to one of a few shared sizes', () => {
    expect(drifted(116, 116)).toBe(false);
    expect(drifted(116 * (DRIFT - 0.05), 116)).toBe(false);
    expect(drifted(116 * (DRIFT + 0.05), 116)).toBe(true);
    expect(drifted(116 / (DRIFT + 0.05), 116)).toBe(true);
    const steps = new Set<number>();
    for (let r = 35; r <= 232; r++) {
      const s = steppedRaster(r);
      steps.add(s);
      expect(drifted(r, s)).toBe(false);
    }
    expect(steps.size).toBeLessThanOrEqual(10);
  });

  it('keeps the squares the size the crisp globe has at 100%, at any zoom', () => {
    // At 100% the grid is the idle globe's own crisp one, on a 1x, 2x and 3x screen.
    for (const ratio of [1, 2, 3]) expect(boardGrid(58 * ratio, ratio)).toEqual(globeCells(58 * ratio, ratio * 0.75));
    for (const ratio of [1, 2, 3]) {
      const base = boardGrid(58 * ratio, ratio);
      for (const k of [0.3, 0.45, 0.62, 0.8, 1.3, 1.7, 2]) {
        const g = boardGrid(rasterFor(58 * k, ratio), ratio);
        expect([g.pitch, g.dot]).toEqual([base.pitch, base.dot]);
        expect(g.offset * 2 + g.cells * g.pitch).toBeLessThanOrEqual(rasterFor(58 * k, ratio));
      }
    }
    // Closer: more squares, not larger ones.
    expect(boardGrid(232, 2).cells).toBeGreaterThan(boardGrid(116, 2).cells);
  });

  it('puts a canvas on whole device pixels, centred in its box', () => {
    // A box at 100.3 CSS px on a 2x screen, 58 px across at zoom 1: its edge is 0.6 device px off.
    const x = snapOffset(100.3, 58, 116, 2, 1);
    expect((100.3 + x) * 2).toBeCloseTo(Math.round((100.3 + x) * 2), 6);
    expect(Math.abs(x * 2)).toBeLessThanOrEqual(0.5 + 1e-9);
    // Zoomed out to 0.63 the offset is in the box's own pixels: 0.63 of them to a CSS pixel.
    const k = 0.63, span = 58 * k, raster = rasterFor(span, 2);
    const off = snapOffset(41.7, span, raster, 2, k);
    const edge = (41.7 + off * k) * 2;
    expect(edge).toBeCloseTo(Math.round(edge), 6);
    expect(Math.abs(off * k * 2)).toBeLessThanOrEqual(1);
  });
});

// ---- the planet's picture ----

describe('the planet', () => {
  /** What the idle globe draws for `crisp` without a ring, on this grid (idleGlobe.ts, draw). */
  function idleSquares(device: number, ratio: number, angle: number, air: boolean): string[] {
    const { cells, pitch, dot, offset } = boardGrid(device, ratio);
    const half = device / 2, reach = half * 1.12;
    const lo = Math.max(0, Math.floor((half - reach - offset) / pitch));
    const hi = Math.min(cells - 1, Math.ceil((half + reach - offset) / pitch));
    const out: string[] = [];
    for (let row = lo; row <= hi; row++) {
      const cy = half - (offset + (row + 0.5) * pitch);
      for (let col = lo; col <= hi; col++) {
        const cx = offset + (col + 0.5) * pitch - half;
        const { level, size } = pointLevel(cx / half, cy / half, angle, 1, 0, null, air && device / pitch >= 20, null);
        const shown = size > 0 ? crispBall(level) : level;
        if (shown <= 0) continue;
        const side = Math.max(1, Math.round(dot * size)), inset = Math.floor((pitch - side) / 2);
        out.push([offset + col * pitch + inset, offset + row * pitch + inset, side, shown].join());
      }
    }
    return out.sort();
  }

  it('is the idle globe\'s crisp, ringless planet, square for square, at any turn', () => {
    for (const [device, ratio] of [[116, 2], [58, 1], [174, 3], [73, 2], [232, 2]] as const) {
      const face = faceFor(device, ratio);
      for (const angle of [0, START_ANGLE, 2.2, 4.71, 6.1]) {
        const canvas = fakeCanvas();
        drawFace(canvas.getContext('2d')!, face, angle, 'white');
        expect(canvas.squares.map((s) => s.join()).sort()).toEqual(idleSquares(device, ratio, angle, true));
      }
    }
  });

  it('turns: the land moves, the lighting and the silhouette hold still', () => {
    const face = faceFor(116, 2);
    const at = (angle: number) => { const c = fakeCanvas(); drawFace(c.getContext('2d')!, face, angle, 'white'); return c.squares; };
    const a = at(1), b = at(1.6);
    // The same squares in the same places (the shell), with other grey steps on them (the land).
    expect(b.map(([x, y, w]) => [x, y, w].join()).sort()).toEqual(a.map(([x, y, w]) => [x, y, w].join()).sort());
    expect(b.map((s) => s.join()).sort()).not.toEqual(a.map((s) => s.join()).sort());
    // Lit from the upper left at any turn: that half is brighter than the lower right.
    for (const squares of [a, b, at(3.3), at(5)]) {
      const mean = (lit: boolean) => { const part = squares.filter(([x, y]) => (x + y < 116) === lit); return part.reduce((sum, s) => sum + s[3], 0) / part.length; };
      expect(mean(true)).toBeGreaterThan(mean(false) + 0.5);
    }
  });

  it('leaves the air off the simple ball, and draws the smallest as one smooth disc', () => {
    const count = (air: boolean) => { const c = fakeCanvas(); drawFace(c.getContext('2d')!, faceFor(116, 2, air), 1, 'white'); return c.squares.length; };
    expect(count(false)).toBeLessThan(count(true));
    expect(faceFor(60, 2, false).air.length).toBe(0);
    const dot = fakeCanvas();
    drawDot(dot.getContext('2d')!, 36, 'white');
    expect(dot.arcs).toBe(1);
    expect(dot.squares.length).toBe(0);
  });
});

// ---- the field ----

describe('the field', () => {
  it('turns any number of globes from one clock: one picture a frame, one loop', () => {
    const w = world();
    const globes = Array.from({ length: 40 }, () => w.add());
    w.advance(3000);
    const turns = w.field.stats.renders - 1;
    // About 12 pictures a second in all, not 12 for each globe.
    expect(turns).toBeGreaterThan(3 * SPIN_FPS - 6);
    expect(turns).toBeLessThanOrEqual(3 * SPIN_FPS + 1);
    expect(w.field.kept).toBe(1);
    expect(w.surfaces.length).toBe(1);
    // Every globe got each of them, copied from the one picture.
    for (const { canvas } of globes) {
      expect(canvas.draws.length).toBe(turns + 1);
      expect(canvas.draws.at(-1)!.from).toBe(w.surfaces[0]);
      expect([canvas.width, canvas.height]).toEqual([116, 116]);
    }
    // Never more than one frame asked for, and one timer between frames.
    expect(w.state.most).toBe(1);
    expect(w.frames.size + w.timers.size).toBe(1);
  });

  it('turns slowly and steadily: a turn in turnSeconds', () => {
    const w = world();
    w.add();
    w.advance(5000);
    const turned = w.field.angle - START_ANGLE;
    expect(turned).toBeGreaterThan(turnRate(30) * 4.6);
    expect(turned).toBeLessThanOrEqual(turnRate(30) * 5);
    w.field.turnSeconds = 15;
    const before = w.field.angle;
    w.advance(2000);
    expect(w.field.angle - before).toBeGreaterThan(turnRate(15) * 1.8);
  });

  it('carries the turn through a zoom: the picture is cut again, the phase is the clock\'s', () => {
    const w = world();
    const { canvas, globe } = w.add();
    w.advance(2000);
    const before = w.field.angle;
    // A zoom to 130%, one step a frame, then rest.
    for (let i = 1; i <= 10; i++) { w.field.view(1 + 0.03 * i); w.advance(1000 / 60); }
    expect(globe.raster).toBe(116);
    w.advance(SETTLE_MS + 400);
    expect(globe.tier).toBe('detail');
    expect(globe.raster).toBe(rasterFor(58 * 1.3, 2));
    expect([canvas.width, canvas.height]).toEqual([globe.raster, globe.raster]);
    // It never started over, and it never stopped: it turned through the zoom at the clock's pace.
    const elapsed = (10 * 1000 / 60 + SETTLE_MS + 400) / 1000;
    expect(w.field.angle - before).toBeGreaterThan(turnRate(30) * (elapsed - 0.2));
    expect(w.field.angle - before).toBeLessThanOrEqual(turnRate(30) * (elapsed + 1 / SPIN_FPS));
    // Zoomed out to a still picture and back: the clock holds while nothing turns, then carries on.
    w.field.view(0.5);
    w.advance(SETTLE_MS + 400);
    expect(globe.tier).toBe('simple');
    const held = w.field.angle;
    w.advance(3000);
    expect(w.field.angle).toBe(held);
    w.field.view(1);
    w.advance(SETTLE_MS + 400);
    expect(globe.tier).toBe('detail');
    expect(w.field.angle).toBeGreaterThan(held);
    expect(w.field.angle - held).toBeLessThan(turnRate(30) * 0.6);
  });

  it('keeps a tier past its edge when the zoom rests there', () => {
    const w = world();
    const { globe } = w.add();
    const rest = (k: number) => { w.field.view(k); w.advance(SETTLE_MS + 300); return globe.tier; };
    expect(rest(0.61)).toBe('detail');   // 35.4 px: under the edge, inside the slack
    expect(rest(0.58)).toBe('simple');   // 33.6 px
    expect(rest(0.64)).toBe('simple');   // 37.1 px: over the edge, inside the slack
    expect(rest(0.66)).toBe('detail');   // 38.3 px
    expect(rest(0.36)).toBe('simple');   // 20.9 px
    expect(rest(0.33)).toBe('dot');      // 19.1 px
    expect(rest(0.4)).toBe('dot');       // 23.2 px
    expect(rest(0.42)).toBe('simple');   // 24.4 px
  });

  it('only scales the picture while the zoom moves, and cross-fades to the new one', () => {
    const w = world();
    const { canvas, globe } = w.add();
    w.advance(500);
    // A small zoom: nothing is cut again until the view rests.
    w.field.view(0.9);
    w.advance(SETTLE_MS - 40);
    expect(globe.raster).toBe(116);
    expect(canvas.draws.every((d) => d.alpha === 1)).toBe(true);
    // At rest: the picture for the new size fades in over the old one, both drawn each frame.
    const drawn = canvas.draws.length;
    w.advance(40 + 1000 / 60 + 60);
    expect(globe.raster).toBe(rasterFor(58 * 0.9, 2));
    const fading = canvas.draws.slice(drawn);
    expect(fading.length).toBeGreaterThanOrEqual(4);
    const pair = fading.slice(-2);
    expect(pair[0]!.alpha + pair[1]!.alpha).toBeCloseTo(1, 6);
    expect(pair[1]!.op).toBe('lighter');
    expect(pair[0]!.from).not.toBe(pair[1]!.from);
    // Then the new picture alone, and the old one is let go.
    w.advance(400);
    expect(canvas.draws.at(-1)!.alpha).toBe(1);
    expect(w.field.kept).toBe(1);
    // A long zoom is cut again on the way, once it is DRIFT off, to one of the shared sizes.
    w.field.view(0.9 / (DRIFT + 0.1));
    w.advance(1000 / 60);
    expect(globe.raster).toBe(steppedRaster(rasterFor(58 * 0.9 / (DRIFT + 0.1), 2)));
    w.advance(SETTLE_MS + 400);
    expect(globe.raster).toBe(rasterFor(58 * 0.9 / (DRIFT + 0.1), 2));
  });

  it('does not draw a globe out of view, and stops altogether when none is in view', () => {
    const w = world();
    const a = w.add(), b = w.add();
    w.advance(1000);
    b.globe.setVisible(false);
    const [drawnA, drawnB, renders] = [a.canvas.draws.length, b.canvas.draws.length, w.field.stats.renders];
    w.advance(1000);
    expect(b.canvas.draws.length).toBe(drawnB);
    expect(a.canvas.draws.length).toBeGreaterThan(drawnA + 8);
    expect(w.field.stats.renders).toBeGreaterThan(renders + 8);
    // The last one leaves the view: no frame, no timer, no picture kept, and the clock holds.
    a.globe.setVisible(false);
    w.advance(200);
    const held = w.field.angle, quiet = w.field.stats.renders;
    w.advance(5000);
    expect(w.field.scheduled).toBe(false);
    expect(w.frames.size + w.timers.size).toBe(0);
    expect(w.field.stats.renders).toBe(quiet);
    expect(w.field.kept).toBe(0);
    expect(w.field.angle).toBe(held);
    // Back in view it shows the others' turn at once, and the turn carries on.
    b.globe.setVisible(true);
    w.advance(1000);
    expect(b.canvas.draws.length).toBeGreaterThan(drawnB + 8);
    expect(w.field.angle).toBeGreaterThan(held);
    // What it missed out of view (a zoom) it shows without a fade.
    a.globe.setVisible(true);
    w.advance(100);
    expect(a.canvas.draws.at(-1)!.alpha).toBe(1);
  });

  it('stops for a hidden window and carries on from where it was', () => {
    const w = world();
    const { canvas } = w.add();
    w.advance(1000);
    w.field.setWindow({ hidden: true });
    const held = w.field.angle, drawn = canvas.draws.length;
    expect(w.frames.size + w.timers.size).toBe(0);
    w.advance(60_000);
    expect(w.field.angle).toBe(held);
    expect(canvas.draws.length).toBe(drawn);
    expect(w.frames.size + w.timers.size).toBe(0);
    w.field.setWindow({ hidden: false });
    w.advance(500);
    // The minute away is not turned through.
    expect(w.field.angle).toBeGreaterThan(held);
    expect(w.field.angle - held).toBeLessThan(turnRate(30) * 0.6);
  });

  it('holds still without focus, while the reader is stale, and with reduced motion', () => {
    for (const hold of [{ focused: false }, { stale: true }, { still: true }]) {
      const w = world();
      const { canvas } = w.add();
      w.advance(1000);
      w.field.setWindow(hold);
      w.advance(200);
      const held = w.field.angle, drawn = canvas.draws.length;
      w.advance(5000);
      expect(w.field.angle).toBe(held);
      expect(canvas.draws.length).toBe(drawn);
      expect(w.field.scheduled).toBe(false);
      w.field.setWindow({ focused: true, stale: false, still: false });
      w.advance(1000);
      expect(w.field.angle).toBeGreaterThan(held);
    }
  });

  it('with reduced motion: one still picture, the right one for the size, swapped at once', () => {
    const w = world();
    w.field.setWindow({ still: true });
    const { canvas, globe } = w.add();
    w.advance(2000);
    expect(canvas.draws.length).toBe(1);
    expect(w.field.angle).toBe(START_ANGLE);
    expect(w.field.scheduled).toBe(false);
    w.field.view(0.5);
    w.advance(SETTLE_MS + 500);
    expect(globe.tier).toBe('simple');
    expect([canvas.width, canvas.height]).toEqual([58, 58]);
    // No cross-fade: each new picture whole, in one draw (one on the way, one at rest).
    expect(canvas.draws.length).toBeLessThanOrEqual(3);
    expect(canvas.draws.every((d) => d.alpha === 1 && d.op === 'source-over')).toBe(true);
    w.field.view(0.32);
    w.advance(SETTLE_MS + 500);
    expect(globe.tier).toBe('dot');
    expect(w.field.scheduled).toBe(false);
  });

  it('follows its box when it is resized, and the screen when its pixel ratio changes', () => {
    const w = world();
    const { canvas, globe } = w.add(58, false);
    w.advance(300);
    globe.setSize(29);
    w.advance(600);
    expect(globe.tier).toBe('simple');
    expect([canvas.width, canvas.height]).toEqual([58, 58]);
    globe.setSize(18);
    w.advance(600);
    expect(globe.tier).toBe('dot');
    globe.setSize(72);
    w.advance(600);
    expect(globe.tier).toBe('detail');
    expect(canvas.width).toBe(144);
    w.state.ratio = 1;
    w.field.remeasure();
    w.advance(600);
    expect(canvas.width).toBe(72);
  });

  it('costs nothing while every globe in view is a still picture', () => {
    const w = world();
    w.field.view(0.5);
    const globes = Array.from({ length: 30 }, () => w.add());
    w.advance(SETTLE_MS + 500);
    const { renders, blits } = w.field.stats;
    expect(globes.every(({ globe }) => globe.tier === 'simple')).toBe(true);
    w.advance(10_000);
    expect(w.field.scheduled).toBe(false);
    expect(w.field.stats).toMatchObject({ renders, blits });
    expect(w.field.kept).toBe(1);
  });

  it('a pan cuts nothing again: only the canvases are put back on whole pixels, once it rests', () => {
    const w = world();
    const { canvas } = w.add();
    w.advance(500);
    let rests = 0;
    w.field.onRest = () => { rests++; };
    const [width, kept] = [canvas.width, w.field.kept];
    for (let i = 0; i < 30; i++) { w.field.view(1); w.advance(1000 / 60); }
    expect(rests).toBe(0);
    w.advance(SETTLE_MS + 100);
    expect(rests).toBe(1);
    expect(canvas.width).toBe(width);
    expect(w.field.kept).toBe(kept);
    expect(canvas.draws.every((d) => d.alpha === 1)).toBe(true);
  });

  it('shares a picture between globes that come into view during a zoom', () => {
    const w = world();
    const globes = Array.from({ length: 30 }, () => w.add());
    for (const { globe } of globes.slice(5)) globe.setVisible(false);
    w.advance(300);
    let most = 0;
    // Zooming out, a few more come into view each frame.
    for (let i = 0; i < 25; i++) {
      w.field.view(1 - 0.012 * (i + 1));
      globes[5 + i]!.globe.setVisible(true);
      w.advance(1000 / 60);
      most = Math.max(most, w.field.kept);
    }
    expect(most).toBeLessThanOrEqual(3);
    w.advance(SETTLE_MS + 500);
    expect(w.field.kept).toBe(1);
    expect(new Set(globes.map(({ globe }) => globe.raster)).size).toBe(1);
  });

  it('lets everything go with its last globe', () => {
    const w = world();
    const a = w.add(), b = w.add();
    w.field.view(0.8);
    w.advance(50);
    a.globe.remove();
    w.advance(500);
    expect(w.field.size).toBe(1);
    expect(w.field.scheduled).toBe(true);
    b.globe.remove();
    expect(w.field.size).toBe(0);
    expect(w.field.kept).toBe(0);
    expect(w.field.scheduled).toBe(false);
    expect(w.frames.size + w.timers.size).toBe(0);
    // The view moving over an empty board asks for nothing.
    w.field.view(0.5);
    expect(w.frames.size + w.timers.size).toBe(0);
  });

  it('shows a globe without a 2D context nothing, and does not spin for it alone', () => {
    const w = world();
    const blind: GlobeCanvas = { width: 0, height: 0, getContext: () => null };
    w.field.add(blind, { css: 58, board: true, ink: 'white' });
    w.advance(1000);
    expect(w.field.stats.blits).toBe(0);
    expect(w.field.angle).toBeGreaterThanOrEqual(START_ANGLE);
    expect(w.state.most).toBeLessThanOrEqual(1);
  });

  it('keeps turning by whole turns without drifting out of range', () => {
    const w = world();
    w.add();
    w.field.turnSeconds = 1;
    w.advance(10_000);
    expect(w.field.angle).toBeGreaterThanOrEqual(0);
    expect(w.field.angle).toBeLessThan(TAU);
  });
});
