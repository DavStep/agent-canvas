// The call's look: the pixel globe is the default (also for settings saved before it was), the
// letters stay when picked since; and the disc's three states follow the call's moods.
import { describe, expect, it } from 'vitest';
import { discLayout, discState } from './camoDisc.ts';
import { DEFAULT_VOICE_SETTINGS, parseVoiceSettings } from './settings.ts';

describe('call look', () => {
  it('defaults to the pixel globe, even over letters saved before 0.2.2', () => {
    expect(DEFAULT_VOICE_SETTINGS.style).toBe('dots');
    expect(parseVoiceSettings(JSON.stringify({ mode: 'speech', style: 'letters' })).style).toBe('dots');
    expect(parseVoiceSettings(JSON.stringify({ style: 'letters', look: 2 })).style).toBe('letters');
    expect(parseVoiceSettings(JSON.stringify({ style: 'dots', look: 2 })).style).toBe('dots');
  });

  it('maps the call’s moods onto voicestage’s idle, speaking and processing', () => {
    expect(discState('listening')).toBe('idle');
    expect(discState('connecting')).toBe('idle');
    expect(discState('muted')).toBe('idle');
    expect(discState('speaking')).toBe('speaking');
    expect(discState('thinking')).toBe('processing');
    expect(discState('acting')).toBe('processing');
  });
});

describe('the call\'s pixel globe reads as a ball (camoDisc discLayout)', () => {
  const cells = discLayout(25);
  const surface = cells.filter((c) => !c.air);
  const at = (i: number, j: number) => cells.find((c) => c.i === i && c.j === j)!;

  it('draws the middle dot whole and shrinks and squashes dots toward the rim', () => {
    const mid = at(12, 12);
    expect(mid.w).toBeCloseTo(mid.h);
    const right = at(24, 12);
    expect(right.w).toBeLessThan(right.h);
    expect(right.h).toBeLessThan(mid.h);
    const top = at(12, 0);
    expect(top.h).toBeLessThan(top.w);
  });

  it('is lit from the upper left, with the lower right in shadow', () => {
    const mean = (pick: (i: number, j: number) => boolean) => { const s = surface.filter((c) => pick(c.i, c.j)); return s.reduce((a, c) => a + c.shade, 0) / s.length; };
    expect(mean((i, j) => i < 10 && j < 10)).toBeGreaterThan(mean((i, j) => i > 14 && j > 14) * 2.5);
    for (const c of surface) { expect(c.shade).toBeGreaterThan(0); expect(c.shade).toBeLessThanOrEqual(1); }
  });

  it('maps every dot to a point on the turning surface, and keeps a faint atmosphere outside it', () => {
    for (const c of surface) { expect(Number.isFinite(c.lon)).toBe(true); expect(Math.abs(c.lat)).toBeLessThanOrEqual(Math.PI / 2); }
    const air = cells.filter((c) => c.air);
    expect(air.length).toBeGreaterThan(4);
    for (const c of air) { expect(c.shade).toBeLessThanOrEqual(0.35); expect(Math.hypot(c.i - 12, c.j - 12)).toBeGreaterThan(12); }
  });
});
