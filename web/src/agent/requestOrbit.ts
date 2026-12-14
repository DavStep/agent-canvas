// The four berths share the rings' plane. Fill opposite sides first and keep a
// request's berth until it lands, so another request never displaces a click target.
import { cssSeconds } from './idleGlobe.ts';
import { ROLL, TILT } from '../../../shared/sphere3d.ts';
import { boardField } from './boardGlobes.ts';

const TAU = 2 * Math.PI;
const offsets = [0, Math.PI, Math.PI / 2, -Math.PI / 2];
export const REQUEST_BERTHS = offsets.length - 1;
export const SPIRAL_MS = 720;

export function moonPose(slot: number, angle: number, radiusFraction = 1) {
  const theta = angle + offsets[slot]! + (1 - radiusFraction) * Math.PI;
  const radius = (57 + slot) * radiusFraction;
  const u = radius * Math.cos(theta);
  const v = radius * Math.sin(theta) * Math.sin(TILT);
  return {
    x: u * Math.cos(ROLL) + v * Math.sin(ROLL),
    y: -u * Math.sin(ROLL) + v * Math.cos(ROLL),
    near: Math.sin(theta) > 0 && radiusFraction > .42,
    scale: .16 + .84 * radiusFraction,
  };
}

/** Uses the same visible-frame tick as the rotating faces. No layout reads in the frame callback. */
export function mountRequestOrbit(host: HTMLElement) {
  const css = getComputedStyle(host);
  const period = cssSeconds(css.getPropertyValue('--t-moon-orbit'), 24);
  const spiral = cssSeconds(css.getPropertyValue('--t-moon-spiral'), SPIRAL_MS / 1000) * 1000;
  let angle = Math.PI;
  type Moon = { el: HTMLElement; slot: number; fraction: number; returning: boolean };
  let moons: Moon[] = [];
  const paint = (moon: Moon) => {
    const progress = moon.fraction * moon.fraction * (3 - 2 * moon.fraction);
    const { x, y, near, scale } = moonPose(moon.slot, angle, progress);
    moon.el.style.setProperty('--moon-pose', `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(3)})`);
    const depth = progress <= .42 ? 'core' : near ? 'near' : 'far';
    if (moon.el.dataset.depth !== depth) moon.el.dataset.depth = depth;
  };
  let menu: HTMLElement | null = null;
  const stop = boardField().onMoonFrame(dt => {
    const held = host.matches(':hover, :focus-within') || menu?.matches(':popover-open');
    if (!held) angle = (angle + dt * TAU / (period * 1000)) % TAU;
    for (const moon of moons) {
      const next = Math.max(0, Math.min(1, moon.fraction + dt / spiral * (moon.returning ? -1 : 1)));
      if (held && next === moon.fraction) continue;
      moon.fraction = next;
      paint(moon);
    }
  });
  return {
    spiral,
    refresh() {
      menu = host.querySelector('[popover]');
      moons = Array.from(host.querySelectorAll<HTMLElement>('button[data-slot]'), el => {
        const existing = moons.find(m => m.el === el);
        const moon = existing ?? { el, slot: Number(el.dataset.slot), fraction: el.hasAttribute('data-handoff') ? 1 : 0, returning: false };
        moon.returning = el.dataset.status === 'done';
        paint(moon);
        return moon;
      });
    },
    dispose: stop,
  };
}
