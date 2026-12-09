// The idle globe's arithmetic: its pixel grid stays on whole device pixels, the far side is never
// drawn, the rim is dimmer than the middle, the land moves as it turns, and the frame cap.
import { describe, expect, it } from 'vitest';
import { cellLevel, cssSeconds, MOON_ORBIT, MOON_PARK, MOON_RADIUS, moonAt, moonLevel, frameDue, globeCells, landAt, LEVELS, pointLevel, bandsFor, orbitAngle, RING_SPAN, RING_SPEED, ringCells, ringGrid, ringValue, sphereAt, turnRate, valueNoise } from './idleGlobe.ts';
import { bodyPoint, frameTheta, project, RING_BANDS, RING_CLEARANCE, ringPoint, SMALL_RING_BANDS } from './sphere3d.ts';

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

describe('the rings (ringCells, ringValue, pointLevel, ringGrid)', () => {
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
    const all = [...cells].map(([k, v]) => ({ ...where(k), ...v }));
    return { g, cells, all };
  };

  it('fill a few bands of dots with a Cassini gap between, at the button\'s size and large', () => {
    for (const [planet, ratio] of [[64 * 2, 2], [264 * 2, 2]] as const) {
      const { all, g } = at(planet, ratio);
      expect(all.length).toBeGreaterThan(60);
      for (const c of all) { expect(c.cover).toBeGreaterThan(0); expect(c.cover).toBeLessThanOrEqual(1); }
      expect(new Set(all.map((c) => c.band)).size).toBe(bandsFor(g.planet / g.pitch).length);
      // Out along the long axis (up to the right): band, gap, band.
      const dir = [Math.cos(0.44), Math.sin(0.44)];
      const onAxis = (d: number) => all.some((c) => Math.hypot(c.x - dir[0]! * d, c.y - dir[1]! * d) < g.pitch / (g.planet / 2) * 0.6);
      const steps = Array.from({ length: 60 }, (_, k) => 1.2 + k * 0.02).map(onAxis);
      const first = steps.indexOf(true);
      const gap = steps.indexOf(false, first);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(gap).toBeGreaterThan(first);
      expect(steps.indexOf(true, gap)).toBeGreaterThan(gap);
    }
    // The small globe gets fewer bands.
    expect(bandsFor(32).length).toBeLessThan(bandsFor(36).length);
  });

  it('cross in front of the ball on their near half; behind it, only beside it', () => {
    const { all } = at(264 * 2, 2);
    const overBall = all.filter((c) => Math.hypot(c.x, c.y) < 0.8);
    expect(overBall.length).toBeGreaterThan(0);
    for (const c of overBall) expect(c.near).toBe(true);
    const front = overBall.find((c) => c.cover >= 0.5)!;
    const drawn = pointLevel(front.x, front.y, 1, 1, 0, { cell: front, value: 0.7 });
    expect(drawn.ring).toBe(true);
    expect(drawn.size).toBeLessThan(1);
    expect(pointLevel(front.x, front.y, 1, 1, 0, null).ring).toBe(false);
    // A far-half dot never covers the ball; beside it, it shows.
    const farCell = { ...front, near: false };
    expect(pointLevel(0, 0.3, 1, 1, 0, { cell: farCell, value: 0.7 }).ring).toBe(false);
    expect(pointLevel(1.7, 0.6, 1, 1, 0, { cell: farCell, value: 0.4 }).ring).toBe(true);
    expect(pointLevel(1.7, 0.6, 1, 1, 0, null).level).toBe(0);
  });

  it('darken the ball where their shadow falls', () => {
    // Somewhere on the lit face the shadow lies; there the ball shows darker.
    let darker = false;
    for (let y = -0.8; y <= 0.8 && !darker; y += 0.05) {
      for (let x = -0.8; x <= 0.8 && !darker; x += 0.05) {
        const plain = pointLevel(x, y, 1, 1, 0, null, true, null);
        const shaded = pointLevel(x, y, 1, 1, 0, null, true, bandsFor(36));
        if (plain.level >= 3 && shaded.level < plain.level) darker = true;
      }
    }
    expect(darker).toBe(true);
  });

  it('orbit as their own body: against the ball\'s turn, 2 to 3 times as fast, inner bands faster', () => {
    // The ball's surface: a feature fixed on it sits at the frame angle its body angle less the
    // turn, so as the ball turns it moves to smaller angles round the axis.
    for (const [x, y] of [[0.1, -0.3], [-0.4, 0.2], [0.5, 0.5]] as const) {
      const n = project(x, y)!.n;
      for (const turn of [0.3, 1.2]) {
        const p = bodyPoint(n, turn);
        const diff = Math.atan2(p[2], p[0]) - frameTheta(n);
        expect(Math.cos(diff - turn)).toBeCloseTo(1, 6);
      }
    }
    // The rings' particles: a clump keeps its phase (theta less orbitAngle), so as the ball turns
    // it moves to larger angles: the other way.
    for (const band of [...RING_BANDS, ...SMALL_RING_BANDS]) {
      for (const r of [band.inner, band.outer]) {
        const pace = orbitAngle(r, 1);
        expect(pace).toBeGreaterThan(2);
        expect(pace).toBeLessThan(3);
      }
    }
    expect(orbitAngle(1.5, 1)).toBeGreaterThan(orbitAngle(2, 1));
    expect(RING_SPEED).toBeGreaterThanOrEqual(2);
    expect(RING_SPEED).toBeLessThanOrEqual(3);
    // On the screen: across the near side, the rings run one way and the face of the ball the other.
    const ringStep = ringPoint(Math.PI / 2 + 0.01, 1.68).sx - ringPoint(Math.PI / 2, 1.68).sx;
    const face = project(0, -0.2)!.n;
    const theta = frameTheta(face);
    const surfaceStep = Math.cos(theta - 0.01) - Math.cos(theta);
    expect(Math.sign(ringStep)).toBe(-Math.sign(surfaceStep));
  });

  it('drift and sparkle with the turn, and hold still when it does (reduced motion)', () => {
    const { all } = at(264 * 2, 2);
    const cell = all.find((c) => c.near && c.cover === 1)!;
    expect(cell).toBeDefined();
    const values = [0, 0.4, 0.8, 1.2].map((t) => ringValue(cell, t, 0.5));
    expect(new Set(values.map((v) => v.toFixed(4))).size).toBeGreaterThan(1);
    expect(ringValue(cell, 0.7, 0.5)).toBe(ringValue(cell, 0.7, 0.5));
    // Bright specks ride the orbit: over a turn, a cell sees one pass now and then.
    const seen = Array.from({ length: 400 }, (_, k) => ringValue(cell, k * 0.02, 0.5));
    expect(Math.max(...seen) / Math.min(...seen)).toBeGreaterThan(1.8);
    // The voice brightens them.
    expect(ringValue(cell, 1, 0.5, 1.7)).toBeGreaterThan(ringValue(cell, 1, 0.5, 1));
  });

  it('stand clear of the ball, with a dark gap at its sides, and have a crisp edge in front of it', () => {
    for (const [planet, ratio] of [[64 * 2, 2], [264 * 2, 2]] as const) {
      const { all } = at(planet, ratio);
      // Out along the long axis, just past the rim: nothing for a good stretch.
      const dir = [Math.cos(0.44), Math.sin(0.44)];
      for (const sign of [1, -1]) {
        for (let d = 1.0; d <= 1.25; d += 0.05) {
          const near = all.some((c) => Math.hypot(c.x - sign * dir[0]! * d, c.y - sign * dir[1]! * d) < 0.05 && Math.hypot(c.x, c.y) > 0.95);
          expect(near).toBe(false);
        }
      }
    }
    expect(RING_CLEARANCE).toBeGreaterThanOrEqual(0.4);
    // In front of the ball, a cell is the ring's only when the ring covers most of it.
    const band = RING_BANDS[1]!;
    const cell = (cover: number) => ({ near: true, light: 0.8, theta: 1.5, r: 1.7, cover, band });
    expect(pointLevel(0.1, -0.5, 1, 1, 0, { cell: cell(0.3), value: 0.3 }).ring).toBe(false);
    expect(pointLevel(0.1, -0.5, 1, 1, 0, { cell: cell(0.8), value: 0.8 }).ring).toBe(true);
    // Their dots are finer than the ball's.
    expect(pointLevel(0.1, -0.5, 1, 1, 0, { cell: cell(0.8), value: 0.8 }).size).toBeLessThan(pointLevel(0, 0, 1, 1, 0, null).size);
  });

  it('keeps the ball\'s pixels as they were, the canvas wider to hold the rings', () => {
    for (const ratio of [1, 2, 3]) {
      const planet = 64 * ratio;
      const g = ringGrid(Math.round(planet * RING_SPAN), ratio);
      expect(g.pitch).toBe(globeCells(planet, ratio).pitch);
      expect(g.cells * g.pitch).toBeLessThanOrEqual(Math.round(planet * RING_SPAN));
      expect(g.planet).toBeCloseTo(planet, -1);
      for (const n of [g.cells, g.pitch, g.dot, g.offset]) expect(Number.isInteger(n)).toBe(true);
    }
    // Every ring cell fits on the canvas, so none is cut off.
    const { all, g } = at(64 * 2, 2);
    for (const c of all) { expect(c.row).toBeGreaterThan(0); expect(c.col).toBeGreaterThan(0); expect(c.row).toBeLessThan(g.cells - 1); expect(c.col).toBeLessThan(g.cells - 1); }
  });
});

describe('the moon', () => {
  it('orbits in the gap between the ball and the rings, in front of the ball on the near half', () => {
    for (let i = 0; i < 64; i++) {
      const theta = (i / 64) * Math.PI * 2;
      const m = moonAt(theta);
      expect(m.near).toBe(Math.sin(theta) > 0);
      expect(MOON_ORBIT + MOON_RADIUS).toBeLessThan(SMALL_RING_BANDS[0]!.inner);
    }
    const parked = moonAt(MOON_PARK);
    expect(parked.near).toBe(true);
    expect(Math.hypot(parked.sx, parked.sy)).toBeLessThan(1);
  });

  it('is lit from the upper left and hidden by the ball on the far half', () => {
    const front = moonAt(Math.PI / 2);
    const step = front.radius / 3;
    const upperLeft = moonLevel(front.sx - step, front.sy + step, step / 2, front, 0)!;
    const lowerRight = moonLevel(front.sx + step, front.sy - step, step / 2, front, 0)!;
    expect(upperLeft.level).toBeGreaterThan(lowerRight.level);
    const back = moonAt(-Math.PI / 2);
    expect(Math.hypot(back.sx, back.sy)).toBeLessThan(1 - back.radius);
    expect(moonLevel(back.sx, back.sy, step / 2, back, 0)).toBeNull();
  });

  it('draws nothing in a cell it barely touches', () => {
    const m = moonAt(0);
    expect(moonLevel(m.sx + m.radius * 1.2, m.sy, m.radius / 4, m, 0)).toBeNull();
  });
});
