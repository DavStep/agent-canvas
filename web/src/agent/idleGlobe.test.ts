// The idle globe's arithmetic: its pixel grid stays on whole device pixels, the far side is never
// drawn, the rim is dimmer than the middle, the land moves as it turns, and the frame cap.
import { describe, expect, it } from 'vitest';
import { cellLevel, cssSeconds, frameDue, globeCells, landAt, LEVELS, pointLevel, RING_SPAN, ringCells, ringGrid, sphereAt, turnRate, valueNoise } from './idleGlobe.ts';

describe('globeCells', () => {
  it('keeps every square on whole device pixels, centred, at any pixel ratio', () => {
    for (const [css, ratio] of [[30, 1], [30, 2], [30, 3], [18, 2], [148, 2]] as const) {
      const device = Math.round(css * ratio);
      const g = globeCells(device, ratio);
      for (const n of [g.cells, g.pitch, g.dot, g.offset]) expect(Number.isInteger(n)).toBe(true);
      expect(g.dot).toBeGreaterThanOrEqual(1);
      expect(g.dot).toBeLessThan(g.pitch);
      expect(g.cells * g.pitch + 2 * g.offset).toBeLessThanOrEqual(device);
      expect(device - g.cells * g.pitch - 2 * g.offset).toBeLessThanOrEqual(1);
    }
  });

  it('draws about one cell per two CSS pixels, so the button looks the same on any screen', () => {
    expect(globeCells(60, 2).cells).toBe(15);
    expect(globeCells(90, 3).cells).toBe(15);
    expect(globeCells(30, 1).cells).toBe(15);
    expect(globeCells(36, 2).cells).toBe(9);
  });

  it('gives the 64px button globe more pixels, not larger ones', () => {
    for (const ratio of [1, 2, 3]) {
      const g = globeCells(64 * ratio, ratio);
      expect(g.cells).toBe(32);
      expect(g.pitch / ratio).toBe(2);
    }
  });
});

describe('sphereAt', () => {
  it('is null off the disc, and faces the viewer most in the middle', () => {
    expect(sphereAt(1, 0, 0)).toBeNull();
    expect(sphereAt(0.8, 0.8, 0)).toBeNull();
    expect(sphereAt(0, 0, 0)!.z).toBeCloseTo(1);
    expect(sphereAt(0.9, 0, 0)!.z).toBeLessThan(0.5);
  });

  it('returns points on the unit sphere, turned by the angle', () => {
    const a = sphereAt(0.3, -0.2, 0)!.p;
    expect(Math.hypot(...a)).toBeCloseTo(1);
    const b = sphereAt(0.3, -0.2, 1)!.p;
    expect(Math.hypot(...b)).toBeCloseTo(1);
    expect(b).not.toEqual(a);
    // A full turn comes back to the same point.
    sphereAt(0.3, -0.2, Math.PI * 2)!.p.forEach((c, i) => expect(c).toBeCloseTo(a[i]!));
  });
});

describe('the surface', () => {
  it('is smooth noise between 0 and 1, the same every time', () => {
    for (let i = 0; i < 50; i++) {
      const n = valueNoise(i * 0.37, i * 0.11 - 3, i * 0.53);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      expect(valueNoise(i * 0.37, i * 0.11 - 3, i * 0.53)).toBe(n);
    }
    expect(Math.abs(valueNoise(1.2, 3.4, 5.6) - valueNoise(1.2001, 3.4, 5.6))).toBeLessThan(0.01);
  });

  it('has both land and sea', () => {
    let land = 0, sea = 0;
    for (let i = 0; i < 400; i++) {
      const lat = Math.asin(((i % 20) + 0.5) / 10 - 1), lon = (Math.floor(i / 20) / 20) * Math.PI * 2;
      const v = landAt([Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)]);
      if (v > 0.9) land++;
      if (v < 0.1) sea++;
    }
    expect(land).toBeGreaterThan(40);
    expect(sea).toBeGreaterThan(40);
  });
});

describe('cellLevel', () => {
  const grid = (cells: number, angle: number) =>
    Array.from({ length: cells }, (_, r) => Array.from({ length: cells }, (_, c) => cellLevel(c, r, cells, angle).level));

  it('draws nothing in the corners and stays within its grey steps', () => {
    const g = grid(15, 0.9);
    expect(g[0]![0]).toBe(0);
    expect(g[14]![14]).toBe(0);
    for (const row of g) for (const level of row) { expect(level).toBeGreaterThanOrEqual(0); expect(level).toBeLessThanOrEqual(LEVELS); }
  });

  it('is dimmer at the rim than in the middle', () => {
    let rim = 0, rimN = 0, mid = 0, midN = 0;
    for (let a = 0; a < 24; a++) {
      const g = grid(15, (a / 24) * Math.PI * 2);
      for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
        const d = Math.hypot(c - 7, r - 7);
        if (d < 3) { mid += g[r]![c]!; midN++; } else if (d > 5.5 && d < 7) { rim += g[r]![c]!; rimN++; }
      }
    }
    expect(rim / rimN).toBeLessThan((mid / midN) * 0.75);
  });

  it('changes as it turns, and a little turn changes only a little', () => {
    const a = grid(15, 0.9).flat();
    const b = grid(15, 0.9 + 0.05).flat();
    const c = grid(15, 0.9 + 1.5).flat();
    const diff = (x: number[], y: number[]) => x.reduce((n, v, i) => n + (v !== y[i] ? 1 : 0), 0);
    expect(diff(a, c)).toBeGreaterThan(diff(a, b));
    expect(diff(a, c)).toBeGreaterThan(20);
  });

  it('brightens with gain (at work it breathes)', () => {
    const sum = (gain: number) => { let s = 0; for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) s += cellLevel(c, r, 15, 0.9, gain).level; return s; };
    expect(sum(1.2)).toBeGreaterThan(sum(1));
  });
});

describe('pace', () => {
  it('reads CSS times', () => {
    expect(cssSeconds('20s', 1)).toBe(20);
    expect(cssSeconds(' 800ms ', 1)).toBe(0.8);
    expect(cssSeconds('', 7)).toBe(7);
    expect(cssSeconds('fast', 7)).toBe(7);
    expect(cssSeconds('0s', 7)).toBe(7);
  });

  it('turns once in the period', () => {
    expect(turnRate(20) * 20).toBeCloseTo(Math.PI * 2);
    expect(turnRate(0)).toBe(0);
  });

  it('caps frames at the rate, keeping a 60 Hz display at an even 30', () => {
    const frames = Array.from({ length: 61 }, (_, i) => i * (1000 / 60));
    let last = -Infinity, drawn = 0;
    for (const t of frames) if (frameDue(t, last, 30)) { last = t; drawn++; }
    expect(drawn).toBe(31);
    expect(frameDue(10, 0, 30)).toBe(false);
  });
});

describe('cellLevel reads as a ball', () => {
  const cells = 32;
  const mean = (pick: (c: number, r: number) => boolean, angles = [0.3, 1.4, 2.6, 4.1, 5.2]) => {
    let sum = 0, n = 0;
    for (const a of angles) for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) if (pick(c, r)) { sum += cellLevel(c, r, cells, a).level; n++; }
    return sum / n;
  };
  const on = (c: number, r: number) => Math.hypot(c + 0.5 - cells / 2, r + 0.5 - cells / 2) < cells * 0.4;

  it('is lit on the upper left and in shadow on the lower right, whatever face is turned to it', () => {
    const upperLeft = mean((c, r) => on(c, r) && c < cells / 2 - 2 && r < cells / 2 - 2);
    const lowerRight = mean((c, r) => on(c, r) && c > cells / 2 + 2 && r > cells / 2 + 2);
    expect(upperLeft).toBeGreaterThan(lowerRight * 2.5);
  });

  it('draws its squares smaller toward the rim', () => {
    const mid = cellLevel(16, 16, cells, 1).size;
    const rim = cellLevel(2, 16, cells, 1).size;
    expect(mid).toBeCloseTo(1, 1);
    expect(rim).toBeLessThan(0.8);
  });

  it('has a faint atmosphere just outside the rim on the lit side, and nothing in the corners', () => {
    let lit = 0, dark = 0;
    for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) {
      const cell = cellLevel(c, r, cells, 1);
      if (!cell.air || cell.level === 0) continue;
      expect(cell.level).toBeLessThanOrEqual(2);
      if (c + r < cells - 1) lit += cell.level; else dark += cell.level;
    }
    expect(lit).toBeGreaterThan(4);
    expect(lit).toBeGreaterThan(dark * 2);
    expect(cellLevel(0, 0, cells, 1).level).toBe(0);
  });
});

describe('the ring (ringCells, pointLevel, ringGrid)', () => {
  const at = (planet: number, ratio: number) => {
    const device = Math.round(planet * RING_SPAN);
    const g = ringGrid(device, ratio);
    const cells = ringCells(g, device);
    const centre = (g.cells - 1) / 2;
    // Each cell's centre in the planet's box (-1 to 1, y up).
    const where = (key: number) => {
      const row = Math.floor(key / g.cells), col = key % g.cells;
      return { row, col, x: ((col - centre) * g.pitch) / (g.planet / 2), y: ((centre - row) * g.pitch) / (g.planet / 2) };
    };
    return { g, cells, where };
  };

  it('is a fine dotted line: one dot thick, two lines on larger globes and one on small ones', () => {
    for (const [planet, ratio, lines] of [[64, 2, 2], [128, 2, 2], [28, 2, 1]] as const) {
      const { g, cells, where } = at(planet * ratio, ratio);
      expect(cells.size).toBeGreaterThan(20);
      // Straight down the middle, below the ball's centre, each line is a dot or two (where the
      // line runs across a cell boundary), never a band.
      const column = [...cells].filter(([, v]) => !v.shadow).map(([k]) => where(k)).filter((c) => c.col === Math.round((g.cells - 1) / 2) && c.y < 0);
      expect(column.length).toBeGreaterThanOrEqual(1);
      expect(column.length).toBeLessThanOrEqual(lines * 2);
      // Out at the ends, beside the ball: dots on every line.
      const ends = [...cells.keys()].map(where).filter((c) => Math.abs(c.x) > 1.3);
      expect(ends.length).toBeGreaterThan(0);
    }
  });

  it('crosses in front of the ball on its near half, and is hidden behind it on its far half', () => {
    const { cells, where } = at(128, 2);
    const overBall = [...cells.entries()].map(([k, v]) => ({ ...where(k), ...v })).filter((c) => !c.shadow && Math.hypot(c.x, c.y) < 0.8);
    expect(overBall.length).toBeGreaterThan(0);
    // Over the ball only the near half shows, and only below the middle.
    for (const c of overBall) { expect(c.near).toBe(true); expect(c.y).toBeLessThan(0); }
    // The near half's dot is drawn over the ball; elsewhere the ball shows as it was.
    const front = overBall[0]!;
    const drawn = pointLevel(front.x, front.y, 1, 1, 0, { near: true, light: 0.8 });
    expect(drawn.ring).toBe(true);
    expect(drawn.size).toBeLessThan(1);
    expect(pointLevel(front.x, front.y, 1, 1, 0, null).ring).toBe(false);
    // Just beside the near half, the ball is in its shadow: darker, and no dot of the ring.
    const shade = [...cells.entries()].map(([k, v]) => ({ ...where(k), ...v })).find((c) => c.shadow && Math.hypot(c.x, c.y) < 0.8)!;
    expect(shade).toBeDefined();
    const lit = pointLevel(-0.3, -0.55, 1, 1, 0, null);
    const shaded = pointLevel(-0.3, -0.55, 1, 1, 0, { near: true, light: 0, shadow: true });
    expect(shaded.ring).toBe(false);
    expect(shaded.level).toBeLessThan(lit.level);
    // A far-half dot never covers the ball.
    expect(pointLevel(0, 0.3, 1, 1, 0, { near: false, light: 0.8 }).ring).toBe(false);
    // Beside the ball, a far-half dot shows; without one, nothing does.
    expect(pointLevel(1.5, 0.1, 1, 1, 0, { near: false, light: 0.3 }).level).toBeGreaterThan(0);
    expect(pointLevel(1.5, 0, 1, 1, 0, null).level).toBe(0);
  });

  it('brightens with the voice (ringGain), and its near half is brighter than its far half', () => {
    expect(pointLevel(1.5, 0, 1, 1, 0, { near: false, light: 0.5 }, true, 1.7).level)
      .toBeGreaterThan(pointLevel(1.5, 0, 1, 1, 0, { near: false, light: 0.5 }, true, 1).level);
    const { cells, where } = at(128, 2);
    const all = [...cells.entries()].filter(([, v]) => !v.shadow).map(([k, v]) => ({ ...where(k), ...v }));
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(all.filter((c) => c.near).map((c) => c.light))).toBeGreaterThan(mean(all.filter((c) => !c.near).map((c) => c.light)));
  });

  it('keeps the ball\'s pixels as they were, the canvas wider to hold the ring', () => {
    for (const ratio of [1, 2, 3]) {
      const planet = 64 * ratio;
      const g = ringGrid(Math.round(planet * RING_SPAN), ratio);
      expect(g.pitch).toBe(globeCells(planet, ratio).pitch);
      expect(g.cells * g.pitch).toBeLessThanOrEqual(Math.round(planet * RING_SPAN));
      expect(g.planet).toBeCloseTo(planet, -1);
      for (const n of [g.cells, g.pitch, g.dot, g.offset]) expect(Number.isInteger(n)).toBe(true);
    }
  });
});
