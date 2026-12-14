import { describe, expect, it } from 'vitest';
import { atmosphere, bandAt, bodyPoint, CAMERA, dotShape, inBallShadow, LIGHT, project, RING_BANDS, RING_OUTER, RING_REACH, ringAt, ringPoint, ringShadow, ROLL, shade, SMALL_RING_BANDS, TILT } from './sphere3d.ts';

const RING_INNER = RING_BANDS[0]!.inner;
const RING_MIDDLE = 1.6;

describe('sphere3d: what makes the pixel globe read as a ball', () => {
  it('projects in perspective: the middle faces the viewer, the rim is the horizon, and less than half the ball shows', () => {
    const mid = project(0, 0)!;
    expect(mid.mu).toBeCloseTo(1);
    expect(mid.n[2]).toBeCloseTo(1);
    const edge = project(0.9999, 0)!;
    expect(edge.mu).toBeLessThan(0.05);
    // At the horizon the surface still leans toward the camera: the far side never shows.
    expect(edge.n[2]).toBeCloseTo(1 / CAMERA, 1);
    expect(project(1.01, 0)).toBeNull();
    expect(project(0.8, 0.8)).toBeNull();
    for (const s of [0.2, 0.5, 0.8, 0.95]) expect(Math.hypot(...project(s, 0)!.n)).toBeCloseTo(1);
    // Perspective packs more of the surface toward the rim than a flat (orthographic) wrap does.
    expect(project(0.8, 0)!.mu).toBeLessThan(Math.sqrt(1 - 0.8 ** 2));
  });

  it('lights one side, with a soft terminator into a dim (never black) night side', () => {
    const towards = shade(project(LIGHT[0] * 0.7, LIGHT[1] * 0.7)!);
    const away = shade(project(-LIGHT[0] * 0.7, -LIGHT[1] * 0.7)!);
    expect(towards).toBeGreaterThan(away * 3);
    expect(away).toBeGreaterThan(0.03);
    // Across the ball the light changes gradually: no step from one cell to the next.
    const along = (x: number) => shade(project(x, 0.36 * Math.sqrt(Math.max(0, 1 - x * x)))!);
    let last = along(-0.95);
    for (let x = -0.94; x <= 0.95; x += 0.01) {
      const now = along(x);
      expect(Math.abs(now - last)).toBeLessThan(0.06);
      last = now;
    }
  });

  it('dims and shrinks dots toward the rim, and foreshortens them along the radius', () => {
    const mid = dotShape(0, 0, project(0, 0)!);
    expect(mid.w).toBeCloseTo(1);
    expect(mid.h).toBeCloseTo(1);
    const right = dotShape(0.95, 0, project(0.95, 0)!);
    expect(right.w).toBeLessThan(right.h);
    expect(right.h).toBeLessThan(1);
    const top = dotShape(0, 0.95, project(0, 0.95)!);
    expect(top.h).toBeLessThan(top.w);
    expect(shade(project(0.95, 0.1)!)).toBeLessThan(shade(project(0.3, 0.1)!));
  });

  it('turns the surface under the light about a tilted axis, a full turn coming back round', () => {
    const n = project(0.3, -0.2)!.n;
    const a = bodyPoint(n, 0);
    const b = bodyPoint(n, 1);
    expect(Math.hypot(...a)).toBeCloseTo(1);
    expect(b).not.toEqual(a);
    bodyPoint(n, Math.PI * 2).forEach((c, i) => expect(c).toBeCloseTo(a[i]!));
    // Tilted: the middle of the face is not on the equator.
    expect(Math.abs(bodyPoint([0, 0, 1], 0)[1])).toBeGreaterThan(0.2);
  });

  it('has a faint atmosphere just outside the rim, on the lit side, and none further out', () => {
    expect(atmosphere(0.5, 0)).toBe(0);
    const lit = atmosphere(LIGHT[0] * 1.04 / Math.hypot(LIGHT[0], LIGHT[1]), LIGHT[1] * 1.04 / Math.hypot(LIGHT[0], LIGHT[1]));
    const dark = atmosphere(-LIGHT[0] * 1.04 / Math.hypot(LIGHT[0], LIGHT[1]), -LIGHT[1] * 1.04 / Math.hypot(LIGHT[0], LIGHT[1]));
    expect(lit).toBeGreaterThan(0);
    expect(lit).toBeLessThanOrEqual(0.35);
    expect(lit).toBeGreaterThan(dark);
    expect(atmosphere(1.3, 0)).toBe(0);
  });
});

describe('sphere3d: the rings', () => {
  const round = (radius: number) => Array.from({ length: 720 }, (_, i) => ringPoint((i / 720) * Math.PI * 2, radius));
  const deg = (r: number) => (r * 180) / Math.PI;

  it('lean across the screen, rising from lower left to upper right, by 20 to 30 degrees', () => {
    const pts = round(RING_OUTER);
    const far = pts.reduce((a, b) => (Math.hypot(b.sx, b.sy) > Math.hypot(a.sx, a.sy) ? b : a));
    // The long axis, folded to a direction: up to the right.
    let lean = deg(Math.atan2(far.sy, far.sx));
    if (lean > 90) lean -= 180;
    if (lean < -90) lean += 180;
    expect(lean).toBeGreaterThan(18);
    expect(lean).toBeLessThan(32);
  });

  it('are seen from 20 to 28 degrees above their plane: an open ellipse, not a sliver', () => {
    expect(deg(TILT)).toBeGreaterThanOrEqual(20);
    expect(deg(TILT)).toBeLessThanOrEqual(28);
    const pts = round(RING_OUTER);
    const major = Math.max(...pts.map((p) => Math.hypot(p.sx, p.sy)));
    const minor = Math.min(...pts.map((p) => Math.hypot(p.sx, p.sy)));
    expect(minor / major).toBeGreaterThan(0.3);
    expect(minor / major).toBeLessThan(0.65);
  });

  it('lie square to the ball\'s axis: the ball and the rings lean together', () => {
    // The axis in view space, rolled and leaned as the rings' plane is, is the ball's own pole.
    const c = Math.cos(ROLL), s = Math.sin(ROLL);
    const axis = [-Math.cos(TILT) * s, Math.cos(TILT) * c, Math.sin(TILT)];
    for (const angle of [0, 1, 4]) bodyPoint(axis, angle).forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0][i]!));
    // Every point of a ring is at the equator: square to that axis.
    for (const p of round(RING_MIDDLE).filter((_, i) => i % 60 === 0)) {
      const sight = ringAt(p.sx, p.sy)!;
      expect(sight.r).toBeCloseTo(RING_MIDDLE, 1);
    }
  });

  it('cross in front of the ball on their near half, and are hidden behind it on their far half', () => {
    const pts = round(RING_INNER);
    expect(pts.filter((p) => p.near).every((p) => !p.hidden)).toBe(true);
    expect(pts.some((p) => !p.near && p.hidden)).toBe(true);
    // The near half passes over the ball's face.
    expect(pts.some((p) => p.near && Math.hypot(p.sx, p.sy) < 0.95)).toBe(true);
    // Straight through the middle, the line of sight meets the rings behind the ball.
    expect(ringAt(0, 0.05)?.hidden ?? true).toBe(true);
  });

  it('have a few bands with a Cassini gap, fewer on a small globe', () => {
    expect(RING_BANDS.length).toBeGreaterThanOrEqual(3);
    expect(SMALL_RING_BANDS.length).toBeGreaterThanOrEqual(2);
    for (const bands of [RING_BANDS, SMALL_RING_BANDS]) {
      const gaps = bands.slice(1).map((b, i) => b.inner - bands[i]!.outer);
      // Every band clear of the ball, and one gap wider than a hair: the Cassini division.
      expect(bands[0]!.inner).toBeGreaterThan(1.2);
      expect(Math.max(...gaps)).toBeGreaterThanOrEqual(0.1);
      const gapAt = bands[gaps.indexOf(Math.max(...gaps))]!.outer + 0.05;
      expect(bandAt(gapAt, bands)).toBeNull();
    }
    expect(bandAt(1.6)!.ink).toBe(1);
    expect(bandAt(3)).toBeNull();
  });

  it('are brighter toward the viewer and the light, and dark in the ball\'s shadow', () => {
    const near = ringPoint(Math.PI / 2, RING_MIDDLE);
    const far = ringPoint(-Math.PI / 2, RING_MIDDLE);
    expect(near.light).toBeGreaterThan(far.light);
    for (const p of round(RING_MIDDLE)) { expect(p.light).toBeGreaterThanOrEqual(0); expect(p.light).toBeLessThanOrEqual(1); }
    // Of the near half, the part toward the light is the brightest.
    const nearHalf = round(RING_MIDDLE).filter((p) => p.near);
    const lit = nearHalf.filter((p) => p.sx * LIGHT[0] + p.sy * LIGHT[1] > 0);
    const unlit = nearHalf.filter((p) => p.sx * LIGHT[0] + p.sy * LIGHT[1] < 0);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(lit.map((p) => p.light))).toBeGreaterThan(mean(unlit.map((p) => p.light)));
    // The ball's shadow: behind it from the light, not in front.
    expect(inBallShadow([-LIGHT[0] * 1.6, -LIGHT[1] * 1.6, -LIGHT[2] * 1.6])).toBe(true);
    expect(inBallShadow([LIGHT[0] * 1.6, LIGHT[1] * 1.6, LIGHT[2] * 1.6])).toBe(false);
  });

  it('cast a faint shadow band across the ball, beside them, and not over all of it', () => {
    let seen = 0, shaded = 0;
    for (let y = -0.95; y <= 0.95; y += 0.05) {
      for (let x = -0.95; x <= 0.95; x += 0.05) {
        const hit = project(x, y);
        if (!hit) continue;
        seen++;
        const light = ringShadow(hit.n);
        expect(light).toBeGreaterThan(0.25);
        if (light < 1) shaded++;
      }
    }
    expect(shaded / seen).toBeGreaterThan(0.05);
    expect(shaded / seen).toBeLessThan(0.4);
    // A band: the middle of the face is clear.
    expect(ringShadow(project(0, 0)!.n)).toBe(1);
  });

  it('fit the drawing box: wider than tall, and within reach', () => {
    expect(RING_REACH.x).toBeGreaterThan(RING_REACH.y);
    for (const p of round(RING_OUTER)) { expect(Math.abs(p.sx)).toBeLessThan(RING_REACH.x); expect(Math.abs(p.sy)).toBeLessThan(RING_REACH.y); }
    expect(RING_REACH.x).toBeLessThan(2.3);
  });
});
