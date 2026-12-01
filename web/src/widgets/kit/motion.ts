// The widget kit's motion hooks (docs/widget-kit.md, "Motion"): when a widget may play its
// arrival, numbers that count to their value, rows that slide to a new place. CSS does the rest
// (motion.css, "Widgets"); everything here gives way to Reduce Motion.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { subscribe } from './ticker.ts';

/** A widget plays its arrival only this soon after it was made (older ones are history). */
export const ARRIVAL_MS = 10_000;
/** At most this many widgets play their arrival at once; the rest appear complete. */
export const MAX_ANIMATING = 8;
const ARRIVAL_PLAY_MS = 1200;
/** How long a widget keeps its arrival mark: past its longest draw-in (a donut's last part), after
    which re-rendered rows and marks no longer replay their entrance. */
export const ARRIVAL_HOLD_MS = 2500;
export const COUNT_MS = 600;
export const FLIP_MS = 250;
export const EASE_STANDARD = 'cubic-bezier(.2, 0, 0, 1)';

export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const played = new Set<string>();
let animating = 0;

/** Forget which widgets played (the gallery's Replay, tests). */
export function forgetArrivals(id?: string): void {
  if (id) played.delete(id); else { played.clear(); animating = 0; }
}

/** Whether this widget plays its arrival now: new (made in the last ARRIVAL_MS, or first seen on the stage), not played on
    this page before, motion allowed, and fewer than MAX_ANIMATING playing. Decided once a mount. */
export function useArrival(id: string, at: number, now: number = Date.now(), opts: { firstSeen?: boolean } = {}): boolean {
  const [plays, setPlays] = useState(() => {
    // `firstSeen`: a widget put on the stage arrives there the first time this page shows it,
    // however long ago it was made (docs/widget-kit.md, "Motion").
    if (reducedMotion() || (!opts.firstSeen && now - at > ARRIVAL_MS) || played.has(id) || animating >= MAX_ANIMATING) {
      played.add(id);
      return false;
    }
    played.add(id);
    animating++;
    setTimeout(() => { animating = Math.max(0, animating - 1); }, ARRIVAL_PLAY_MS);
    return true;
  });
  useEffect(() => {
    if (!plays) return;
    const t = setTimeout(() => setPlays(false), ARRIVAL_HOLD_MS);
    return () => clearTimeout(t);
  }, [plays]);
  return plays;
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** A number written straight into its element as it counts (no React render per frame). `text` is
    what to render first; `ref` goes on the element. On arrival (animate) it counts from `from`
    (0); later changes count from the value shown. A new `shape` (the figure's words or units
    changed) jumps to the new text: counting under new units would show figures never meant. */
export function useTween<E extends HTMLElement = HTMLElement>(value: number, format: (n: number) => string,
  opts: { animate: boolean; from?: number; duration?: number; shape?: string }): { ref: RefObject<E | null>; text: string } {
  const ref = useRef<E | null>(null);
  const start0 = opts.animate && !reducedMotion() ? (opts.from ?? 0) : value;
  const shown = useRef<number>(start0);
  const [text] = useState(() => format(start0));
  const fmt = useRef(format);
  fmt.current = format;
  const duration = opts.duration ?? COUNT_MS;
  // The value the last run settled on: a run with the same value (React's StrictMode runs effects
  // twice) is not a change, so only a real change after the first one flashes.
  const settled = useRef<number | null>(null);
  const shape = opts.shape ?? '';
  const lastShape = useRef(shape);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    const changed = settled.current !== null && settled.current !== value;
    settled.current = value;
    const reshaped = lastShape.current !== shape;
    lastShape.current = shape;
    // A change is marked under Reduce Motion too: there the mark is a tint that fades, nothing moves.
    if (changed) flash(el);
    if (reducedMotion() || from === value || reshaped) {
      shown.current = value;
      el.textContent = fmt.current(value);
      return;
    }
    let t0: number | null = null;
    return subscribe((now) => {
      if (t0 === null) t0 = now === Infinity ? 0 : now;
      const p = now === Infinity ? 1 : Math.min(1, (now - t0) / duration);
      const v = p >= 1 ? value : from + (value - from) * easeOut(p);
      shown.current = v;
      el.textContent = fmt.current(v);
      return p < 1;
    });
  }, [value, duration, shape]);

  return { ref, text };
}

/** A value that changed after arrival flashes once (motion.css, `[data-changed]`); restarting the
    attribute replays it when changes come quickly. */
function flash(el: HTMLElement): void {
  el.removeAttribute('data-changed');
  void el.offsetWidth;
  el.setAttribute('data-changed', '');
  el.addEventListener('animationend', () => el.removeAttribute('data-changed'), { once: true });
}

/** Rows that change place slide there (FLIP): children with `data-key` inside `container`. */
export function useFlip(container: RefObject<HTMLElement | null>, keys: readonly string[]): void {
  const last = useRef(new Map<string, { left: number; top: number }>());
  const sig = keys.join('\u0000');
  useLayoutEffect(() => {
    const box = container.current;
    if (!box) return;
    // Places are kept relative to the list, so a list that scrolled with its chat has not "moved".
    const origin = box.getBoundingClientRect();
    const now = new Map<string, { left: number; top: number }>();
    for (const el of box.querySelectorAll<HTMLElement>(':scope > [data-key]')) {
      const r = el.getBoundingClientRect();
      const rect = { left: r.left - origin.left, top: r.top - origin.top };
      now.set(el.dataset.key!, rect);
      const was = last.current.get(el.dataset.key!);
      if (!was || reducedMotion() || typeof el.animate !== 'function') continue;
      const dx = was.left - rect.left;
      const dy = was.top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: FLIP_MS, easing: EASE_STANDARD });
    }
    last.current = now;
  }, [container, sig]);
}
