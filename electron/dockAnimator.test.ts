import { describe, expect, it } from 'vitest';
import type { AttentionFacts } from '../shared/attention.ts';
import { DockAnimator, dockTone, DOCK_FPS } from './dockAnimator.ts';
import type { PlanetTone } from './planetIcon.ts';

const idle: AttentionFacts = { state: 'idle', need: null };
const working: AttentionFacts = { state: 'working', need: null };
const approval: AttentionFacts = { state: 'needs_you', need: 'permission' };
const done: AttentionFacts = { state: 'needs_you', need: 'reply', lastAnswer: 'Fixed the bug and ran the tests.' };
const asks: AttentionFacts = { state: 'needs_you', need: 'reply', lastAnswer: 'Should I also update the docs?' };
const interrupted: AttentionFacts = { state: 'needs_you', need: 'interrupted' };
const look: AttentionFacts = { state: 'needs_you', need: 'reply', lastAnswer: 'Took the screenshots.', look: [{ kind: 'image', path: '/tmp/after.png' }] };

describe('dockTone', () => {
  it('rests when nothing is happening, and finished work with nothing to check stays at rest', () => {
    expect(dockTone({ sessions: [] })).toBe('idle');
    expect(dockTone({ sessions: [idle, done] })).toBe('idle');
  });
  it('shows work, then a need, then an interruption, the most pressing winning', () => {
    expect(dockTone({ sessions: [idle, working] })).toBe('working');
    expect(dockTone({ sessions: [working, approval] })).toBe('needs');
    expect(dockTone({ sessions: [working, asks] })).toBe('needs');
    expect(dockTone({ sessions: [approval, interrupted] })).toBe('interrupted');
  });
  it('shows something to look at in purple, below a need and above work', () => {
    expect(dockTone({ sessions: [working, look] })).toBe('look');
    expect(dockTone({ sessions: [look, approval] })).toBe('needs');
    expect(dockTone({ sessions: [look], agent: approval })).toBe('needs');
  });
  it('counts the canvas agent when it waits on an approval or a question, or works', () => {
    expect(dockTone({ sessions: [], agent: approval })).toBe('needs');
    expect(dockTone({ sessions: [], agent: { state: 'needs_you', need: 'question' } })).toBe('needs');
    expect(dockTone({ sessions: [], agent: done })).toBe('idle');
    expect(dockTone({ sessions: [], agent: working })).toBe('working');
  });
});

/** An animator on a hand-turned clock. */
function rig() {
  const shown: [number, PlanetTone][] = [];
  let tick: (() => void) | null = null;
  let interval = 0;
  const a = new DockAnimator({
    show: (i, t) => shown.push([i, t]),
    every: (ms, fn) => { interval = ms; tick = fn; return () => { tick = null; }; },
  }, 10);
  return { a, shown, step: () => tick?.(), running: () => tick !== null, interval: () => interval };
}

describe('DockAnimator', () => {
  it('turns DOCK_FPS frames a second once started, and loops', () => {
    const r = rig();
    r.a.start();
    expect(r.running()).toBe(true);
    expect(r.interval()).toBe(1000 / DOCK_FPS);
    for (let i = 0; i < 11; i++) r.step();
    expect(r.shown.map(([i]) => i)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1]);
  });
  it('turns twice as fast at work', () => {
    const r = rig();
    r.a.start();
    r.a.setTone('working');
    r.step(); r.step();
    expect(r.shown.at(-1)).toEqual([4, 'working']);
  });
  it('holds still while hidden, locked, in Low Power Mode, with Reduce Motion, or turned off', () => {
    for (const patch of [{ hidden: true }, { locked: true }, { lowPower: true }, { reducedMotion: true }, { enabled: false }]) {
      const r = rig();
      r.a.start();
      r.step();
      r.a.set(patch);
      expect(r.running()).toBe(false);
      expect(r.a.moving).toBe(false);
    }
  });
  it('still shows a new state at once while holding still, on the frame it holds', () => {
    const r = rig();
    r.a.set({ reducedMotion: true });
    r.a.start();
    expect(r.running()).toBe(false);
    r.a.setTone('needs');
    expect(r.shown).toEqual([[0, 'idle'], [0, 'needs']]);
  });
  it('picks up again where it stopped, and never hands the Dock the same image twice', () => {
    const r = rig();
    r.a.start();
    r.step(); r.step();
    r.a.set({ hidden: true });
    r.a.set({ hidden: false });
    r.step();
    expect(r.shown.map(([i]) => i)).toEqual([0, 1, 2, 3]);
    r.a.setTone('idle');
    expect(r.shown).toHaveLength(4);
  });
});
