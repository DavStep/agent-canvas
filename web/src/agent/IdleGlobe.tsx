// The canvas agent's globe as a React element: one canvas, mounted once, told the agent's state and
// whether a call's globe covers it (idleGlobe.ts draws it). Every globe in the app is this one, the
// bottom-left button's, scaled to its box: the Needs-you strip's, the agent panel's empty state and
// the call's. With its ring (on by default) the canvas reaches out past the box on every side, so
// the ring has room; it takes no clicks, so the box (a button's hit area) stays what it was.
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { onMicLevel } from '../voice/micLevel.ts';
import { mountIdleGlobe, RING_SPAN, type IdleGlobeHandle, type IdleGlobeKind } from './idleGlobe.ts';

// Sized outright: a canvas is a replaced element, so `inset` with an auto size would not stretch
// it; it would take its own pixel size, which the globe sets from its box, and grow every frame.
const OUT = `${-((RING_SPAN - 1) / 2) * 100}%`;
const RINGED: CSSProperties = { inset: 'auto', left: OUT, top: OUT, width: `${RING_SPAN * 100}%`, height: `${RING_SPAN * 100}%`, pointerEvents: 'none' };

/** `listen`: the ring brightens gently with the owner's voice (during a call). `ball` false: the
    ball is away (flown off to be the agent's panel) and only its rings are drawn. `crisp`: drawn
    clean, for a small mark (the top bar's): see idleGlobe.ts. */
export function IdleGlobe({ kind, paused = false, ring = true, listen = false, ball = true, crisp = false, followAgent = false }: { kind: IdleGlobeKind; paused?: boolean; ring?: boolean; listen?: boolean; ball?: boolean; crisp?: boolean; followAgent?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const globe = useRef<IdleGlobeHandle | null>(null);
  const first = useRef({ kind, paused, ball });
  first.current = { kind, paused, ball };
  useEffect(() => {
    // A page that cannot tell when the globe is in view (jsdom, in the unit tests) has no canvas to
    // draw on either: the orb stays an empty circle, and its name and badge still say it all.
    if (!canvas.current || typeof IntersectionObserver !== 'function') return;
    const follow = followAgent ? document.querySelector<HTMLCanvasElement>('.agent-btn canvas.agent-idle-globe') : null;
    const g = mountIdleGlobe(canvas.current, { kind: first.current.kind, ring, crisp, follow });
    g.setPaused(first.current.paused);
    g.setBall(first.current.ball);
    globe.current = g;
    return () => { g.dispose(); globe.current = null; };
  }, [ring, crisp, followAgent]);
  useEffect(() => { globe.current?.setKind(kind); }, [kind]);
  useEffect(() => { globe.current?.setPaused(paused); }, [paused]);
  useLayoutEffect(() => { globe.current?.setBall(ball); }, [ball]);
  useEffect(() => {
    if (!listen) { globe.current?.setLevel(0); return; }
    return onMicLevel((level) => globe.current?.setLevel(level));
  }, [listen]);
  return <canvas ref={canvas} className={`agent-globe agent-idle-globe${ring ? ' has-ring' : ''}`} data-globe="idle" data-ring={ring ? 'on' : undefined}
    style={ring ? RINGED : undefined} aria-hidden="true" />;
}
