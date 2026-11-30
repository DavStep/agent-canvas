// Project cards and request moons share one field. It draws directly to these canvases,
// choosing a face for each screen size and turning without a React render.
import { useEffect, useRef } from 'react';
import { mountBoardGlobe } from './boardGlobes.ts';

export function BoardGlobe({ fixedDetail = false }: { fixedDetail?: boolean } = {}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // A page that cannot tell when a globe is in view (jsdom, in the unit tests) has no canvas to
    // draw on either: the box stays empty, and the card's name and state line still say it all.
    if (!canvas.current || typeof IntersectionObserver !== 'function') return;
    return mountBoardGlobe(canvas.current, fixedDetail);
  }, [fixedDetail]);
  return <canvas ref={canvas} className="agent-globe board-globe" data-globe="board" aria-hidden="true" />;
}
