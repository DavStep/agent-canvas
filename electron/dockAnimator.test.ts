import { describe, expect, it } from 'vitest';
import type { AttentionFacts } from '../shared/attention.ts';
import { DockAnimator, dockTone, DOCK_FPS, FADE_MS, FADE_STEPS } from './dockAnimator.ts';
import type { PlanetTone } from './planetIcon.ts';

const idle: AttentionFacts = { state: 'idle', need: null };
const working: AttentionFacts = { state: 'working', need: null };
const approval: AttentionFacts = { state: 'needs_you', need: 'permission' };
const done: AttentionFacts = { state: 'needs_you', need: 'reply', lastAnswer: 'Fixed the bug and ran the tests.' };
const asks: AttentionFacts = { state: 'needs_you', need: 'reply', lastAnswer: 'Should I also update the docs?' };
const interrupted: AttentionFacts = { state: 'needs_you', need: 'interrupted' };
const look: AttentionFacts = { state: 'needs_you', need: 'reply', lastAnswer: 'Took the screenshots.', look: [{ kind: 'image', path: '/tmp/after.png' }] };

describe('dockTone', () => {
  it('shows unread completions once no turn is running', () => {
    expect(dockTone({ sessions: [] })).toBe('idle');
    expect(dockTone({ sessions: [idle, done] })).toBe('done');
    expect(dockTone({ sessions: [idle, working, working, working, done] })).toBe('working');
    expect(dockTone({ sessions: [done], agent: working })).toBe('working');
    expect(dockTone({ sessions: [done, look] })).toBe('look');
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

/** An animator on a hand-turned clock: the turn's timer, and a crossfade's. */
function rig() {
  const shown: [number, PlanetTone][] = [];
  const fades: { from: PlanetTone; t: number }[] = [];
  const timers = new Map<number, () => void>();
  const a = new DockAnimator({
    show: (i, t, fade) => { shown.push([i, t]); if (fade) fades.push(fade); },
    every: (ms, fn) => { timers.set(ms, fn); return () => { if (timers.get(ms) === fn) timers.delete(ms); }; },
  }, 10);
  const turnMs = 1000 / DOCK_FPS;
  return {
    a, shown, fades,
    step: () => timers.get(turnMs)?.(),
    fadeStep: () => timers.get(FADE_MS / FADE_STEPS)?.(),
    running: () => timers.has(turnMs),
    fading: () => timers.has(FADE_MS / FADE_STEPS),
    interval: () => (timers.has(turnMs) ? turnMs : 0),
  };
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
    while (r.fading()) r.fadeStep();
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
    expect(r.fades).toEqual([]);
    expect(r.fading()).toBe(false);
  });
  it('crossfades a new state in FADE_STEPS images over FADE_MS while it turns, then shows it whole', () => {
    const r = rig();
    r.a.start();
    r.a.setTone('done');
    expect(r.fading()).toBe(true);
    for (let i = 0; i < FADE_STEPS; i++) r.fadeStep();
    expect(r.fading()).toBe(false);
    expect(r.fades.map((f) => f.from)).toEqual(Array(FADE_STEPS).fill('idle'));
    expect(r.fades.map((f) => f.t)).toEqual([1, 2, 3, 4].map((k) => k / (FADE_STEPS + 1)));
    expect(r.shown.at(-1)).toEqual([0, 'done']);
    expect(r.shown).toHaveLength(1 + FADE_STEPS + 1);
  });
  it('drops a crossfade when it has to hold still, on the new state', () => {
    const r = rig();
    r.a.start();
    r.a.setTone('needs');
    r.a.set({ hidden: true });
    expect(r.fading()).toBe(false);
    expect(r.shown.at(-1)).toEqual([0, 'needs']);
    expect(r.fades).toHaveLength(1);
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
