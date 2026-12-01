// @vitest-environment jsdom
import { act, createElement, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARRIVAL_MS, forgetArrivals, useArrival, useTween } from './motion.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A frame clock the test drives.
let frames: ((t: number) => void)[] = [];
let clock = 0;
const step = (ms: number) => { clock += ms; const due = frames; frames = []; due.forEach((f) => f(clock)); };
let reduce = false;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  frames = []; clock = 0; reduce = false; forgetArrivals();
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => { frames.push(f); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const fmt = (n: number) => String(Math.round(n));
let setValue: (n: number) => void = () => {};
function Counter({ initial, animate }: { initial: number; animate: boolean }) {
  const [v, set] = useState(initial);
  setValue = set;
  const t = useTween(v, fmt, { animate });
  return createElement('span', { ref: t.ref }, t.text);
}
const text = () => host.textContent;

describe('useArrival', () => {
  function Probe({ id, at, now }: { id: string; at: number; now: number }) {
    return createElement('i', null, useArrival(id, at, now) ? 'plays' : 'still');
  }
  it('plays for a widget that just arrived', () => {
    act(() => root.render(createElement(Probe, { id: 'w-1', at: 1000, now: 1000 })));
    expect(text()).toBe('plays');
  });
  it('stays still for a widget older than ARRIVAL_MS (reopened history)', () => {
    act(() => root.render(createElement(Probe, { id: 'w-2', at: 0, now: ARRIVAL_MS + 1000 })));
    expect(text()).toBe('still');
  });
  it('plays only once for the same widget', () => {
    act(() => root.render(createElement(Probe, { id: 'w-3', at: 0, now: 0 })));
    act(() => root.unmount()); root = createRoot(host);
    act(() => root.render(createElement(Probe, { id: 'w-3', at: 0, now: 0 })));
    expect(text()).toBe('still');
  });
  it('plays under StrictMode, which runs its first render twice', () => {
    act(() => root.render(createElement(StrictMode, null, createElement(Probe, { id: 'w-5', at: 0, now: 0 }))));
    expect(text()).toBe('plays');
  });
  it('stays still with Reduce Motion', () => {
    reduce = true;
    act(() => root.render(createElement(Probe, { id: 'w-4', at: 0, now: 0 })));
    expect(text()).toBe('still');
  });
});

describe('useTween', () => {
  it('shows the final value at once when not animating', () => {
    act(() => root.render(createElement(Counter, { initial: 42, animate: false })));
    expect(text()).toBe('42');
  });
  it('counts up from 0 on arrival and ends on the exact value', () => {
    act(() => root.render(createElement(Counter, { initial: 100, animate: true })));
    expect(text()).toBe('0');
    act(() => step(16)); act(() => step(300));
    const mid = Number(text());
    expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(100);
    act(() => step(400)); act(() => step(16));
    expect(text()).toBe('100');
  });
  it('tweens a change from the shown value, never from 0', () => {
    act(() => root.render(createElement(Counter, { initial: 10, animate: false })));
    act(() => setValue(20));
    act(() => step(16)); act(() => step(200));
    const mid = Number(text());
    expect(mid).toBeGreaterThanOrEqual(10); expect(mid).toBeLessThan(20);
    act(() => step(800));
    expect(text()).toBe('20');
  });
  it('marks a later change so it flashes, but not the arrival count', () => {
    act(() => root.render(createElement(Counter, { initial: 100, animate: true })));
    const el = host.querySelector('span')!;
    act(() => step(16)); act(() => step(800));
    expect(el.hasAttribute('data-changed')).toBe(false);
    act(() => setValue(120));
    expect(el.hasAttribute('data-changed')).toBe(true);
  });
  it('marks a change under Reduce Motion too (a tint fades, nothing moves)', () => {
    reduce = true;
    act(() => root.render(createElement(Counter, { initial: 10, animate: false })));
    act(() => setValue(30));
    expect(host.querySelector('span')!.hasAttribute('data-changed')).toBe(true);
    expect(host.textContent).toBe('30');
  });
  it('does not flash the arrival count under StrictMode (its effects run twice)', () => {
    act(() => root.render(createElement(StrictMode, null, createElement(Counter, { initial: 100, animate: true }))));
    expect(host.querySelector('span')!.hasAttribute('data-changed')).toBe(false);
  });
  it('jumps to the new value with Reduce Motion', () => {
    reduce = true;
    act(() => root.render(createElement(Counter, { initial: 10, animate: true })));
    expect(text()).toBe('10');
    act(() => setValue(30));
    expect(text()).toBe('30');
  });
});
