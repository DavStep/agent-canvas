// The canvas agent's globe as a React element: one canvas, mounted once, told the agent's state and
// whether a call's globe covers it (idleGlobe.ts draws it). Every globe in the app is this one, the
// bottom-left button's, scaled to its box: the Needs-you strip's, the agent panel's empty state and
// the call's. With its ring (on by default) the canvas reaches out past the box on every side, so
// the ring has room; it takes no clicks, so the box (a button's hit area) stays what it was.
import { useEffect, useRef, type CSSProperties } from 'react';
import { onMicLevel } from '../voice/micLevel.ts';
import { mountIdleGlobe, type IdleGlobeHandle, type IdleGlobeKind } from './idleGlobe.ts';
import { RING_SPAN } from '../../../shared/planet.ts';

// Sized outright: a canvas is a replaced element, so `inset` with an auto size would not stretch
// it; it would take its own pixel size, which the globe sets from its box, and grow every frame.
const OUT = `${-((RING_SPAN - 1) / 2) * 100}%`;
const RINGED: CSSProperties = { inset: 'auto', left: OUT, top: OUT, width: `${RING_SPAN * 100}%`, height: `${RING_SPAN * 100}%`, pointerEvents: 'none' };

/** The corner button draws the rings into a sibling canvas on the same tick so CSS can fade the face alone. */
export function IdleGlobe({ kind, paused = false, ring = true, listen = false, separateRings = false, crisp = false, followAgent = false }: { kind: IdleGlobeKind; paused?: boolean; ring?: boolean; listen?: boolean; separateRings?: boolean; crisp?: boolean; followAgent?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rings = useRef<HTMLCanvasElement>(null);
  const globe = useRef<IdleGlobeHandle | null>(null);
  const first = useRef({ kind, paused });
  first.current = { kind, paused };
  useEffect(() => {
    // A page that cannot tell when the globe is in view (jsdom, in the unit tests) has no canvas to
    // draw on either: the orb stays an empty circle, and its name and badge still say it all.
    if (!canvas.current || typeof IntersectionObserver !== 'function') return;
    const follow = followAgent ? document.querySelector<HTMLCanvasElement>('.agent-btn canvas.agent-idle-globe') : null;
    const g = mountIdleGlobe(canvas.current, { kind: first.current.kind, ring, crisp, follow, rings: rings.current });
    g.setPaused(first.current.paused);
    globe.current = g;
    return () => { g.dispose(); globe.current = null; };
  }, [ring, crisp, followAgent, separateRings]);
  useEffect(() => { globe.current?.setKind(kind); }, [kind]);
  useEffect(() => { globe.current?.setPaused(paused); }, [paused]);
  useEffect(() => {
    if (!listen) { globe.current?.setLevel(0); return; }
    return onMicLevel((level) => globe.current?.setLevel(level));
  }, [listen]);
  return <><canvas ref={canvas} className={`agent-globe agent-idle-globe${ring ? ' has-ring' : ''}`} data-globe="idle" data-ring={ring && !separateRings ? 'on' : undefined}
    style={ring ? RINGED : undefined} aria-hidden="true" />
    {separateRings && <canvas ref={rings} className="agent-globe agent-rings" data-ring="on" style={RINGED} aria-hidden="true" />}
  </>;
}
