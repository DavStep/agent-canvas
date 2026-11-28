import { describe, expect, it } from 'vitest';
import { easeBeam, glowShape } from './ComposerGlow.tsx';
import { composerStatus } from './Composer.tsx';
import { withSpoken } from './dictation.ts';

describe('the composer light', () => {
  it('rises fast and falls slower', () => {
    // 60 ms toward a loud level: about two thirds of the way; 60 ms back toward silence: about a fifth.
    const up = easeBeam(0, 1, 0.06);
    expect(up).toBeCloseTo(1 - Math.exp(-1), 5);
    const down = easeBeam(1, 0, 0.06);
    expect(1 - down).toBeCloseTo(1 - Math.exp(-0.2), 5);
    expect(easeBeam(0.4, 0.4, 0.016)).toBe(0.4);
    expect(easeBeam(0.5, 1, -1)).toBe(0.5);
  });

  it('is a faint sliver in silence and fills about 60% of the box when loud', () => {
    const quiet = glowShape(0);
    const loud = glowShape(1);
    expect(quiet.height).toBeLessThan(0.2);
    expect(quiet.width).toBeLessThan(0.5);
    expect(loud.width).toBe(1);
    expect(quiet.opacity).toBeGreaterThan(0);
    expect(quiet.opacity).toBeLessThan(0.5);
    expect(quiet.core).toBe(0);
    // The dome is 78% of the box tall and its bands fade out by 78% of it.
    expect(loud.height * 0.78 * 0.78).toBeGreaterThan(0.55);
    expect(loud.height * 0.78 * 0.78).toBeLessThan(0.7);
    expect(loud.opacity).toBe(1);
    expect(glowShape(2)).toEqual(loud);
    expect(glowShape(0.5).height).toBeGreaterThan(quiet.height);
  });
});

describe('the composer status line', () => {
  it('says something only when there is something to say', () => {
    expect(composerStatus({ listening: false, running: false, waiting: false })).toBeNull();
    expect(composerStatus({ listening: false, running: true, waiting: false })).toEqual({ word: 'Working', tone: 'live' });
    expect(composerStatus({ listening: false, running: true, waiting: true })).toEqual({ word: 'Waiting for you', tone: 'needs' });
    expect(composerStatus({ listening: true, running: true, waiting: true })).toEqual({ word: 'Listening', tone: 'live' });
  });
});

describe('dictation', () => {
  it('adds what was heard after what the field held', () => {
    expect(withSpoken('', ' hello there ')).toBe('hello there');
    expect(withSpoken('Fix the', 'login page')).toBe('Fix the login page');
    expect(withSpoken('Fix the\n', 'login page')).toBe('Fix the\nlogin page');
    expect(withSpoken('Keep', '   ')).toBe('Keep');
  });
});
