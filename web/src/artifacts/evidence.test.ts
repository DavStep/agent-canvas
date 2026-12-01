import { describe, expect, test } from 'vitest';
import type { MediaArtifact } from '../../../shared/artifacts.ts';
import { evidenceGroups, SHOWN_UNLISTED, wheelZoomFactor } from './evidence.ts';

const item = (id: string, extra: Partial<MediaArtifact> = {}): MediaArtifact => ({ id, kind: 'image', name: `${id}.png`, at: 1, from: 'saved', ...extra });
const ids = (list: MediaArtifact[]) => list.map((m) => m.id);

describe('a walkthrough\'s evidence groups', () => {
  test('listed media come first in the session\'s order; the rest is "Also found" with tiny and blank images last', () => {
    const media = [item('a', { listed: true }), item('icon', { compact: true }), item('b', { listed: true, compact: true }), item('shot'), item('blank', { compact: true }), item('sheet')];
    const g = evidenceGroups(media);
    expect(ids(g.primary)).toEqual(['a', 'b']);
    expect(ids(g.other)).toEqual(['shot', 'sheet', 'icon', 'blank']);
    expect(g.otherLabel).toBe('Also found');
  });

  test('a walkthrough that lists no media still shows evidence: the first found screenshots, crops and blanks behind the disclosure', () => {
    const media = [item('icon1', { compact: true }), item('s1'), item('icon2', { compact: true }), item('s2'), item('s3'), item('clip', { kind: 'video' }), item('s4'), item('s5')];
    const g = evidenceGroups(media);
    expect(g.primary).toHaveLength(SHOWN_UNLISTED);
    expect(ids(g.primary)).toEqual(['s1', 's2', 's3', 'clip']);
    expect(ids(g.other)).toEqual(['s4', 's5', 'icon1', 'icon2']);
    expect(g.otherLabel).toBe('More evidence');
  });

  test('few items need no disclosure, and nothing is lost or repeated', () => {
    const few = evidenceGroups([item('a'), item('b', { compact: true })]);
    expect(ids(few.primary)).toEqual(['a', 'b']);
    expect(few.other).toEqual([]);
    const media = Array.from({ length: 30 }, (_, i) => item(`m${i}`, { listed: i % 3 === 0, compact: i % 5 === 0 }));
    const all = evidenceGroups(media);
    expect(ids([...all.primary, ...all.other]).sort()).toEqual(ids(media).sort());
    expect(evidenceGroups([])).toEqual({ primary: [], other: [], otherLabel: 'More evidence' });
  });
});

describe('zooming the viewer with the wheel', () => {
  const zoomAfter = (events: { deltaY: number; deltaMode?: number; ctrlKey?: boolean }[]) =>
    events.reduce((k, e) => k * wheelZoomFactor({ deltaMode: 0, ctrlKey: false, ...e }), 1);

  test('a wheel notch is a step, not a jump', () => {
    expect(zoomAfter([{ deltaY: -100 }])).toBeCloseTo(1.22, 2);
    expect(zoomAfter([{ deltaY: 100 }])).toBeCloseTo(0.82, 2);
    expect(zoomAfter([{ deltaY: -3, deltaMode: 1 }])).toBeCloseTo(Math.exp(0.096), 5);
  });

  test('a two-finger swipe stays in hand: 400 px of scroll is a little over 2x, not the limit', () => {
    const swipe = Array.from({ length: 20 }, () => ({ deltaY: -20 }));
    expect(zoomAfter(swipe)).toBeGreaterThan(2);
    expect(zoomAfter(swipe)).toBeLessThan(2.5);
  });

  test('a pinch zooms at the board\'s rate, and one runaway event is capped', () => {
    expect(wheelZoomFactor({ deltaY: -5, deltaMode: 0, ctrlKey: true })).toBeCloseTo(Math.exp(0.05), 5);
    expect(wheelZoomFactor({ deltaY: -900, deltaMode: 0, ctrlKey: true })).toBeCloseTo(Math.exp(0.25), 5);
    expect(wheelZoomFactor({ deltaY: -5000, deltaMode: 0, ctrlKey: false })).toBeCloseTo(Math.exp(0.48), 5);
    expect(wheelZoomFactor({ deltaY: 0, deltaMode: 0, ctrlKey: false })).toBe(1);
  });
});
