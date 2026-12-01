// @vitest-environment jsdom
// Fixes from the release 1 review: figures that change their words, rows that slide by scroll,
// arrival marks that outlive the arrival, rows whose words are cut off.
import { act, createElement as h, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetArrivals, useArrival, useFlip } from './motion.ts';
import { NumText } from './Num.tsx';
import { Row } from './Row.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let frames: ((t: number) => void)[] = [];
let clock = 0;
const step = (ms: number) => { clock += ms; const due = frames; frames = []; due.forEach((f) => f(clock)); };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  frames = []; clock = 0; forgetArrivals();
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => { frames.push(f); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

let setText: (s: string) => void = () => {};
function Figure({ initial }: { initial: string }) {
  const [t, set] = useState(initial);
  setText = set;
  return h(NumText, { text: t, animate: false });
}

describe('NumText keeps its words right', () => {
  it('same number, new words: shows the new words', () => {
    act(() => root.render(h(Figure, { initial: '3 failed' })));
    act(() => setText('3 passed'));
    expect(host.textContent).toBe('3 passed');
  });
  it('new units: jumps to the new text instead of counting under them', () => {
    act(() => root.render(h(Figure, { initial: '45¢' })));
    act(() => setText('$1.20'));
    expect(host.textContent).toBe('$1.20');
  });
  it.each(['#0042', '007', '1,2,3', '1.50.2'])('%s is shown as written', (text) => {
    expect(renderToStaticMarkup(h(NumText, { text, animate: true }))).toContain(`>${text}<`);
  });
});

describe('useFlip', () => {
  it('a list that scrolled with its page does not slide when it changes', () => {
    let boxTop = 0;
    const animate = vi.fn();
    function List({ keys }: { keys: string[] }) {
      const ref = { current: null as HTMLUListElement | null };
      const box = useState(() => ref)[0];
      useFlip(box, keys);
      return h('ul', { ref: (el: HTMLUListElement | null) => {
        box.current = el;
        if (el) el.getBoundingClientRect = () => ({ top: boxTop, left: 0 }) as DOMRect;
      } }, keys.map((k, i) => h('li', { key: k, 'data-key': k, ref: (el: HTMLLIElement | null) => {
        if (!el) return;
        el.getBoundingClientRect = () => ({ top: boxTop + 30 * keys.indexOf(k), left: 0 }) as DOMRect;
        el.animate = animate as never;
        void i;
      } })));
    }
    act(() => root.render(h(List, { keys: ['a', 'b'] })));
    boxTop = -400; // the chat scrolled
    act(() => root.render(h(List, { keys: ['a', 'b', 'c'] })));
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('useArrival', () => {
  it('lets go of the arrival once it has played, so later re-renders do not replay it', () => {
    vi.useFakeTimers();
    function Probe() { return h('i', null, useArrival('w-late', Date.now()) ? 'plays' : 'still'); }
    act(() => root.render(h(Probe)));
    expect(host.textContent).toBe('plays');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(host.textContent).toBe('still');
  });
});

describe('Row', () => {
  it('a cut-off label or detail can still be read in full', () => {
    const out = renderToStaticMarkup(h(Row, { label: 'A long check label', detail: 'Failed · because of a long reason' }));
    expect(out).toContain('title="A long check label"');
    expect(out).toContain('title="Failed · because of a long reason"');
  });
});
