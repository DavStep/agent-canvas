// The composer's light while the microphone listens: a soft spectral dome rising from the box's
// bottom edge, as in the owner's reference video of the app voicestage was drawn from. Concentric
// bands, blue at the core through teal, green and amber to a red halo, warmer to the left and
// pinker to the right. It follows the microphone's level (voice/micLevel.ts): a faint sliver in
// silence, swelling up and out to about 60% of the box's height and past its sides, and brighter
// while the owner talks, easing back
// when they stop (attack 60 ms, release 300 ms), its bands drifting a little sideways. Transform
// and opacity only, one frame loop that runs only while it listens or is still easing out.
// With reduced motion it holds a small still glow while listening.
//
// voicestage (github.com/snek-git/voicestage, used with permission; see NOTICE) drives a glow
// round its call composer from the same kind of meter (web/js/panel.js, `--beam`).
import { useEffect, useRef } from 'react';
import { micLevel } from '../voice/micLevel.ts';

const ATTACK_S = 0.06;
const RELEASE_S = 0.3;
/** In silence the dome is a sliver this tall and this wide (shares of its full size), and this bright. */
const REST_HEIGHT = 0.14;
const REST_WIDTH = 0.36;
const REST_OPACITY = 0.4;
const DRIFT_PX = 6;
const DRIFT_S = 3.4;

/** One step of the beam toward the level: quick to rise, slower to fall. */
export function easeBeam(beam: number, level: number, dt: number): number {
  const tau = level > beam ? ATTACK_S : RELEASE_S;
  return beam + (level - beam) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

/** The dome's height and width shares and opacity for a beam (0 to 1) while listening: it grows
    up and out from the middle of the box's foot as the voice gets louder. */
export function glowShape(beam: number): { height: number; width: number; opacity: number; core: number } {
  const b = Math.max(0, Math.min(1, beam));
  return {
    height: REST_HEIGHT + (1 - REST_HEIGHT) * b,
    width: REST_WIDTH + (1 - REST_WIDTH) * b ** 1.6,
    opacity: REST_OPACITY + (1 - REST_OPACITY) * b ** 0.75,
    core: b * b,
  };
}

export function ComposerGlow({ active }: { active: boolean }) {
  const dome = useRef<HTMLDivElement>(null);
  const core = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const d = dome.current;
    const c = core.current;
    if (!d || !c) return;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const paint = (beam: number, on: boolean, t: number) => {
      const s = glowShape(beam);
      const drift = still ? 0 : Math.sin((t / DRIFT_S) * Math.PI * 2) * DRIFT_PX * (0.3 + beam);
      d.style.transform = `translateX(calc(-50% + ${drift.toFixed(1)}px)) scale(${s.width.toFixed(3)}, ${s.height.toFixed(3)})`;
      d.style.opacity = on ? s.opacity.toFixed(3) : '0';
      c.style.opacity = on ? s.core.toFixed(3) : '0';
    };
    if (still) {
      // A small still glow while listening; nothing follows the voice.
      paint(active ? 0.25 : 0, active, 0);
      return;
    }
    let beam = 0;
    let last = performance.now();
    let frame = 0;
    let shown = active;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      beam = easeBeam(beam, active && !document.hidden ? micLevel() : 0, dt);
      // Off: fade the opacity with the beam, then stop the loop.
      if (!active) shown = beam > 0.01;
      paint(beam, active || shown, now / 1000);
      if (active || shown) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return (
    <div className="cp-glow" aria-hidden="true" data-active={active ? 'yes' : 'no'}>
      <div ref={dome} className="cp-glow-dome" />
      <div ref={core} className="cp-glow-core" />
    </div>
  );
}
