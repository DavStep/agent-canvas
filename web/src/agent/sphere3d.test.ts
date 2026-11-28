import { describe, expect, it } from 'vitest';
import { atmosphere, bodyPoint, CAMERA, dotShape, LIGHT, project, RING_INNER, RING_MIDDLE, RING_OUTER, RING_REACH, ringPoint, shade } from './sphere3d.ts';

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

describe('sphere3d: the ring', () => {
  const round = (radius: number) => Array.from({ length: 720 }, (_, i) => ringPoint((i / 720) * Math.PI * 2, radius));

  it('lies in the equator\'s plane, tilted with the axis: its near half below the middle and in front, its far half above and behind', () => {
    const front = ringPoint(Math.PI / 2, RING_OUTER);
    expect(front.near).toBe(true);
    expect(front.hidden).toBe(false);
    expect(front.sx).toBeCloseTo(0);
    expect(front.sy).toBeLessThan(-0.5);
    // In front of the ball: it crosses the ball's lower part.
    expect(Math.abs(front.sy)).toBeLessThan(1.2);
    const back = ringPoint(-Math.PI / 2, RING_OUTER);
    expect(back.near).toBe(false);
    expect(back.sy).toBeGreaterThan(0.3);
    expect(back.hidden).toBe(true);
    // The ends, beside the ball, are never covered.
    for (const t of [0, Math.PI]) expect(ringPoint(t, RING_INNER).hidden).toBe(false);
  });

  it('reaches out past the ball on both sides and is seen nearly edge-on', () => {
    for (const radius of [RING_INNER, RING_MIDDLE, RING_OUTER]) {
      const pts = round(radius);
      const wide = Math.max(...pts.map((p) => p.sx)) - Math.min(...pts.map((p) => p.sx));
      const tall = Math.max(...pts.map((p) => p.sy)) - Math.min(...pts.map((p) => p.sy));
      expect(Math.max(...pts.map((p) => p.sx))).toBeGreaterThan(1.4);
      expect(Math.max(...pts.map((p) => Math.hypot(p.sx, p.sy)))).toBeLessThan(RING_REACH);
      expect(tall).toBeLessThan(wide * 0.45);
    }
    // Only part of the far half is covered; none of the near half is.
    const pts = round(RING_OUTER);
    expect(pts.some((p) => p.hidden)).toBe(true);
    expect(pts.filter((p) => p.near).every((p) => !p.hidden)).toBe(true);
  });

  it('fades with depth: its near side brighter than its far side', () => {
    const near = ringPoint(Math.PI / 2, RING_MIDDLE);
    const far = ringPoint(-Math.PI / 2, RING_MIDDLE);
    expect(near.light).toBeGreaterThan(far.light);
    for (const p of round(RING_MIDDLE)) { expect(p.light).toBeGreaterThan(0); expect(p.light).toBeLessThanOrEqual(1); }
  });
});
