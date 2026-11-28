// The idle globe as a React element: one canvas, mounted once, told the agent's state and whether a
// call's globe covers it (idleGlobe.ts draws it).
import { useEffect, useRef } from 'react';
import { mountIdleGlobe, type IdleGlobeHandle, type IdleGlobeKind } from './idleGlobe.ts';

export function IdleGlobe({ kind, paused = false }: { kind: IdleGlobeKind; paused?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const globe = useRef<IdleGlobeHandle | null>(null);
  const first = useRef({ kind, paused });
  first.current = { kind, paused };
  useEffect(() => {
    // A page that cannot tell when the globe is in view (jsdom, in the unit tests) has no canvas to
    // draw on either: the orb stays an empty circle, and its name and badge still say it all.
    if (!canvas.current || typeof IntersectionObserver !== 'function') return;
    const g = mountIdleGlobe(canvas.current, { kind: first.current.kind });
    g.setPaused(first.current.paused);
    globe.current = g;
    return () => { g.dispose(); globe.current = null; };
  }, []);
  useEffect(() => { globe.current?.setKind(kind); }, [kind]);
  useEffect(() => { globe.current?.setPaused(paused); }, [paused]);
  return <canvas ref={canvas} className="agent-globe agent-idle-globe" data-globe="idle" aria-hidden="true" />;
}
