import { describe, expect, it } from 'vitest';
import { cssSeconds, frameDue, turnRate } from './idleGlobe.ts';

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
