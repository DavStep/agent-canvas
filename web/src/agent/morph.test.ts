import { describe, expect, it } from 'vitest';
import { FLIGHT_MS, flightFrames, frameAt, orbKeyframes, RING_LIFT, RING_WAKE, ringKeyframes, shapeKeyframes, SOCKET_OPACITY, type FlightPlan } from './morph.ts';

// The demo window: the orb in the canvas's bottom-left corner, the panel docked right.
const plan: FlightPlan = {
  orb: { x: 24, y: 828, width: 48, height: 48 },
  glyph: 30,
  panel: { x: 872, y: 116, width: 560, height: 776 },
  mark: { x: 889, y: 127, width: 18, height: 18 },
  radius: 14,
};
const centre = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const near = (a: number, b: number, by = 0.01) => expect(Math.abs(a - b)).toBeLessThan(by);

describe('frameAt', () => {
  it('is the round button at one end and the panel at the other', () => {
    const start = frameAt(plan, 0, 0);
    expect(start.box).toEqual(plan.orb);
    expect(start.radius).toBe(24);
    expect(start.orb).toEqual({ x: 48, y: 852, scale: 1, opacity: 1, stretch: 0, angle: 0 });
    // The surface is not there yet: the ball leaves bare.
    expect(start.opacity).toBe(0);
    const end = frameAt(plan, 1, 1);
    near(end.box.x, plan.panel.x); near(end.box.y, plan.panel.y);
    near(end.box.width, plan.panel.width); near(end.box.height, plan.panel.height);
    near(end.radius, 14);
    // The orb ends on the mark beside the panel's title, at the mark's size.
    near(end.orb.x, 898); near(end.orb.y, 136); near(end.orb.scale, 18 / 30);
  });

  it('stays round while it is small and squares off as it grows', () => {
    const early = frameAt(plan, 0.3, 0.1);
    near(early.radius, Math.min(early.box.width, early.box.height) / 2, 8);
    const late = frameAt(plan, 1, 0.9);
    expect(late.radius).toBeLessThan(30);
    expect(late.radius).toBeLessThan(Math.min(late.box.width, late.box.height) / 4);
  });

  it('without a mark on the panel, the orb fades on the surface instead of travelling to one', () => {
    const f = frameAt({ ...plan, mark: null }, 1, 1);
    expect(f.orb.opacity).toBe(0);
    near(f.orb.x, centre(plan.panel).x);
  });
});

describe('flightFrames', () => {
  it('opening: leaves from the button, lands exactly on the panel, and only ever grows', () => {
    const frames = flightFrames('open', plan);
    expect(frames[0]!.offset).toBe(0);
    expect(frames.at(-1)!.offset).toBe(1);
    expect(frames[0]!.box).toEqual(plan.orb);
    near(frames.at(-1)!.box.width, plan.panel.width);
    near(frames.at(-1)!.box.x, plan.panel.x);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.offset).toBeGreaterThan(frames[i - 1]!.offset);
      expect(frames[i]!.box.width).toBeGreaterThanOrEqual(frames[i - 1]!.box.width);
    }
  });

  it('flies a bowed path, above the straight line between the two', () => {
    const frames = flightFrames('open', plan);
    const a = centre(plan.orb);
    const b = centre(plan.panel);
    const off = frames.map((f) => {
      const c = centre(f.box);
      // Signed distance from the straight line; positive is the upper side.
      return ((b.x - a.x) * (a.y - c.y) - (a.x - c.x) * (b.y - a.y)) / Math.hypot(b.x - a.x, b.y - a.y);
    });
    expect(Math.max(...off)).toBeGreaterThan(60);
    expect(Math.min(...off)).toBeGreaterThan(-0.01);
  });

  it('closing: the ball slows to a round, centered landing', () => {
    const frames = flightFrames('close', plan);
    near(frames[0]!.box.width, plan.panel.width);
    near(frames[0]!.box.height, plan.panel.height);
    const last = frames.at(-1)!;
    near(last.box.x, plan.orb.x); near(last.box.y, plan.orb.y); near(last.box.width, 48); near(last.radius, 24);
    near(last.orb.scale, 1);
    expect(last.orb.stretch).toBe(0);
    expect(last.opacity).toBe(0);
    const home = centre(plan.orb);
    const distance = frames.map(f => Math.hypot(f.orb.x - home.x, f.orb.y - home.y));
    for (let i = 1; i < frames.length; i++) expect(distance[i]!).toBeLessThanOrEqual(distance[i - 1]!);
    expect(Math.min(...frames.map(f => f.orb.stretch))).toBe(0);
    expect(distance.at(-2)!).toBeLessThan(distance.at(-3)! / 2);
    // While the panel's content fades on it, the surface has barely moved.
    const early = frames.find((f) => f.offset * FLIGHT_MS.close >= 60)!;
    expect(early.box.width).toBeGreaterThan(plan.panel.width * 0.85);
  });

  it('in flight the ball is drawn out along its way, never by much, and turns with its path without spinning', () => {
    for (const dir of ['open', 'close'] as const) {
      const frames = flightFrames(dir, plan);
      const most = Math.max(...frames.map((f) => f.orb.stretch));
      expect(most).toBeGreaterThan(0.08);
      expect(most).toBeLessThanOrEqual(0.2);
      for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]!.orb.angle - frames[i - 1]!.orb.angle)).toBeLessThan(45);
    }
  });

  it('both ways fit the time a morph may take; the trip home is shorter than the way out, including its landing', () => {
    for (const ms of Object.values(FLIGHT_MS)) {
      expect(ms).toBeGreaterThanOrEqual(350);
      expect(ms).toBeLessThanOrEqual(500);
    }
    expect(FLIGHT_MS.close).toBeLessThan(FLIGHT_MS.open);
  });
});

describe('keyframes', () => {
  it('the surface is only transformed: at the button it is the panel scaled down, its corners and border undone by the scale', () => {
    const [first] = shapeKeyframes(flightFrames('open', plan), plan.panel);
    expect(first).toEqual({
      offset: 0,
      transform: 'translate(24px, 828px) scale(0.086, 0.062)',
      borderRadius: '280px / 388px',
      borderWidth: '16.17px 11.67px',
      opacity: '0',
    });
    const last = shapeKeyframes(flightFrames('open', plan), plan.panel).at(-1)!;
    expect(last.transform).toBe('translate(872px, 116px) scale(1, 1)');
    expect(last.borderRadius).toBe('14px / 14px');
    expect(last.borderWidth).toBe('1px 1px');
  });

  it('the ball is moved by its centre, and drawn out along its way without turning the planet', () => {
    const frames = orbKeyframes(flightFrames('open', plan), 30);
    expect(String(frames[0]!.transform)).toMatch(/^translate\(33px, 837px\) rotate\((-?[\d.]+)deg\) scale\(([\d.]+), ([\d.]+)\) rotate\((-?[\d.]+)deg\) scale\(1\)$/);
    const [, a, along, across, back] = /rotate\((-?[\d.]+)deg\) scale\(([\d.]+), ([\d.]+)\) rotate\((-?[\d.]+)deg\)/.exec(String(frames[0]!.transform))!.map(Number);
    expect(back).toBeCloseTo(-a!, 2);
    expect(along! * across!).toBeCloseTo(1, 2);
    expect(String(frames.at(-1)!.transform)).toMatch(/^translate\(883px, 121px\) .* scale\(0\.6\)$/);
  });
});

describe('the rings and the dock, on the flight\'s clock', () => {
  const at = (frames: Keyframe[], t: number) => frames.reduce((best, k) => (Math.abs(Number(k.offset) - t) < Math.abs(Number(best.offset) - t) ? k : best));
  const opacity = (k: Keyframe) => Number(k.opacity);

  it('opening: the rings dim as the ball lifts off, done by the time it clears them, and stay dim', () => {
    const ring = ringKeyframes('open');
    expect(opacity(ring[0]!)).toBe(1);
    expect(opacity(at(ring, RING_LIFT / 2))).toBeLessThan(0.8);
    expect(opacity(at(ring, RING_LIFT))).toBeCloseTo(SOCKET_OPACITY, 2);
    expect(opacity(ring.at(-1)!)).toBeCloseTo(SOCKET_OPACITY, 2);
  });

  it('restores the rings to full opacity without changing their shape', () => {
    const ring = ringKeyframes('close');
    expect(opacity(at(ring, RING_WAKE - 0.05))).toBeCloseTo(SOCKET_OPACITY, 2);
    expect(opacity(ring.at(-1)!)).toBe(1);
    for (const frame of ring) expect(frame.transform).toBeUndefined();
  });
});
