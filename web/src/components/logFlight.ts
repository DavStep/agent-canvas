// The selected card, result or list row lends its portrait to the chat header. Measure both ends once. Chromium
// interpolates a handful of transforms and rounded clips while the conversation stays laid out.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { instant } from '../useClosing.ts';

export interface LogSource {
  mark: ReactNode;
  box: DOMRect;
  icon: HTMLElement;
  /** Restore the issuing control and return the visible landing target for its portrait. */
  restore(): HTMLElement | null;
}
export interface LogRoute extends LogSource { id: string; revealCard?(): void }
export const LOG_CHAT_EXIT_MS = 275;
const OPEN_MS = 395;

function flight(panel: HTMLElement, mark: HTMLElement, source: HTMLElement, from: DOMRect, opening: boolean) {
  const app = panel.parentElement!;
  const dest = mark.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  if (!box.width || !from.width || !dest.width) {
    app.removeAttribute('data-log-flying');
    return null;
  }
  const dx = dest.x - from.x, dy = dest.y - from.y;
  const bead = document.createElement('div');
  bead.className = 'log-flight';
  bead.setAttribute('aria-hidden', 'true');
  bead.inert = true;
  const copy = mark.cloneNode(true) as HTMLElement;
  // Cloning a canvas copies its dimensions but leaves the bitmap blank. Carry the current globe
  // frame from the card, including on first open before the header globe has painted.
  const globe = copy.querySelector('canvas');
  const frame = (opening ? source : mark).querySelector('canvas') ?? mark.querySelector('canvas');
  if (globe && frame && frame.width && frame.height) {
    globe.width = frame.width;
    globe.height = frame.height;
    globe.getContext('2d')?.drawImage(frame, 0, 0);
  }
  bead.append(copy);
  Object.assign(bead.style, { left: from.x + 'px', top: from.y + 'px', width: from.width + 'px', height: from.height + 'px' });
  // Manual top-layer placement keeps the flying portrait in front of the returning log.
  bead.popover = 'manual';
  document.body.append(bead);
  bead.showPopover();
  const options: KeyframeAnimationOptions = { duration: OPEN_MS, fill: 'both' };
  const animations: Animation[] = [];
  function animate(el: Element, frames: Keyframe[]) { animations.push(el.animate(frames, options)); }
  const bend = Math.min(56, Math.hypot(dx, dy) * .10);
  const frames: Keyframe[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, u = t*t*(3-2*t);
    frames.push({ offset: .74*t, transform: `translate(${dx*u}px,${dy*u-4*bend*u*(1-u)}px)` });
  }
  frames.push({ ...frames[frames.length - 1], offset: 1 });
  animate(bead, frames);
  const skin = document.createElement('i');
  bead.prepend(skin);
  const angle = Math.atan2(dy, dx);
  animate(skin, [
    { opacity: 0, transform: 'scale(.8)' },
    { offset: .27, opacity: 1, transform: `rotate(${angle}rad) scale(2.3,.92)` },
    { offset: .68, opacity: 1, transform: 'scale(1.3)' },
    { offset: .82, opacity: 0, transform: 'scale(1)' }, { opacity: 0 },
  ]);
  const inset = (w: number, h: number, x: number, y: number, radius: string) =>
    `inset(${y}px ${box.width-x-w}px ${box.height-y-h}px ${x}px round ${radius})`;
  const x = dest.x - box.x, y = dest.y - box.y;
  const seed = inset(dest.width, dest.height, x, y, '12px');
  animate(panel, [
    { clipPath: seed, opacity: 0 }, { offset: .51, clipPath: seed, opacity: 0, easing: 'ease-in' },
    { offset: .66, clipPath: inset(box.width*.21, box.height*.16, x*.45, y*.45, '15px 40px 70px 32px'), opacity: 1, easing: 'cubic-bezier(.18,.68,.22,1)' },
    { clipPath: 'inset(0px 0px 0px 0px round var(--radius-pane))', opacity: 1 },
  ]);
  for (const el of panel.querySelectorAll(':scope > .cs-bar, :scope > .desk')) {
    animate(el, [{ opacity: 0 }, { offset: .66, opacity: 0 }, { opacity: 1 }]);
  }
  animate(mark, [{ opacity: 0 }, { offset: .92, opacity: 0 }, { opacity: 1 }]);
  animate(bead, [{ opacity: 1 }, { offset: .92, opacity: 1 }, { opacity: 0 }]);
  function direct(out: boolean) {
    for (const a of animations) {
      a.updatePlaybackRate(out ? 1 : -OPEN_MS / LOG_CHAT_EXIT_MS);
      a.play();
    }
  }
  if (!opening) for (const a of animations) a.currentTime = OPEN_MS;
  direct(opening);
  return {
    panel, source, direct, clock: animations[0]!,
    cancel() {
      for (const a of animations) a.cancel();
      source.removeAttribute('data-flying');
      app.removeAttribute('data-log-flying');
      bead.remove();
    },
  };
}

export function useLogFlight(route: LogRoute | null, id: string | null, full: boolean, clear: () => void) {
  const active = useRef<ReturnType<typeof flight>>(null);
  const previous = useRef<LogRoute | null>(null);
  useLayoutEffect(() => {
    const was = previous.current;
    const returning = !!route && was === route && id === null;
    previous.current = route && route.id === id ? route : null;
    function stop() {
      active.current?.cancel();
      active.current = null;
    }
    if (!route) { stop(); return; }
    if (!returning && route.id !== id) { stop(); document.querySelector('.app[data-log-flying]')?.removeAttribute('data-log-flying'); clear(); return; }
    const row = returning ? route.restore() : null;
    const panel = document.querySelector<HTMLElement>('.app > .chat-screen.is-panel');
    const mark = panel?.querySelector<HTMLElement>('.log-mark');
    function land() {
      stop();
      if (returning) clear();
      else route?.revealCard?.();
    }
    if (full || !panel || !mark || !panel.animate || instant() || document.hidden || (!returning && was === route)) {
      document.querySelector('.app[data-log-flying]')?.removeAttribute('data-log-flying');
      if (returning || was !== route) land(); else stop();
      return;
    }
    if (active.current && active.current.panel === panel && active.current.source === route.icon) {
      active.current.direct(!returning);
    } else {
      stop();
      const box = returning ? row?.getBoundingClientRect() : route.box;
      if (box) active.current = flight(panel, mark, route.icon, box, !returning);
    }
    const current = active.current;
    if (!current) { land(); return; }
    route.icon.setAttribute('data-flying', '');
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    function detach() {
      window.removeEventListener('resize', finish);
      media.removeEventListener('change', finish);
      document.removeEventListener('visibilitychange', finish);
    }
    function finish() {
      if (active.current !== current) return;
      detach();
      land();
    }
    current.clock.onfinish = finish;
    // Changing either endpoint invalidates the flight. Land it before the next paint.
    window.addEventListener('resize', finish);
    media.addEventListener('change', finish);
    document.addEventListener('visibilitychange', finish);
    return detach;
  }, [route, id, full, clear]);
  useLayoutEffect(() => () => active.current?.cancel(), []);
}
