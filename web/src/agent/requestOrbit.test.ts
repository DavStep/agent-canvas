import { describe, expect, it } from 'vitest';
import { moonPose, REQUEST_BERTHS } from './requestOrbit.ts';
import { ROLL, TILT } from '../../../shared/sphere3d.ts';

describe('request moon placement', () => {
  it('projects the rings’ tilt and roll and distinguishes the front and back crossings', () => {
    const side = moonPose(0, 0);
    expect(Math.atan2(side.y, side.x)).toBeCloseTo(-ROLL);
    const front = moonPose(0, Math.PI / 2);
    const back = moonPose(0, -Math.PI / 2);
    expect(front.near).toBe(true);
    expect(back.near).toBe(false);
    expect(front.y).toBeCloseTo(-back.y);
    expect(Math.hypot(front.x, front.y)).toBeCloseTo(57 * Math.sin(TILT));
  });

  it('keeps all four 32px circular targets apart for the entire orbit', () => {
    for (let step = 0; step < 360; step++) {
      const berths = Array.from({ length: REQUEST_BERTHS + 1 }, (_, i) => moonPose(i, step * Math.PI / 180));
      for (const [i, a] of berths.entries()) for (const b of berths.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(32);
      }
    }
  });

  it('spirals through a quarter turn at half radius and merges behind the planet', () => {
    const centre = moonPose(0, 0, 0);
    const halfway = moonPose(0, 0, .5);
    expect(Math.hypot(centre.x, centre.y)).toBe(0);
    expect(centre.near).toBe(false);
    expect(halfway.x).toBeCloseTo(moonPose(0, Math.PI / 2).x / 2);
    expect(halfway.y).toBeCloseTo(moonPose(0, Math.PI / 2).y / 2);
    expect(centre.scale).toBeLessThan(halfway.scale);
  });
});
