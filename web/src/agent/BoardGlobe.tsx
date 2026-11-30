// A globe on the board (a project orchestrator's, on its card): the canvas agent's planet without
// its rings, turning slowly. One canvas, mounted once and never told anything again: the turn, the
// picture for its size on the screen and when to hold still are all boardGlobes.ts's, which draws
// every globe on the board from one clock. So nothing here re-renders while it turns.
import { useEffect, useRef } from 'react';
import { mountBoardGlobe } from './boardGlobes.ts';

export function BoardGlobe() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // A page that cannot tell when a globe is in view (jsdom, in the unit tests) has no canvas to
    // draw on either: the box stays empty, and the card's name and state line still say it all.
    if (!canvas.current || typeof IntersectionObserver !== 'function') return;
    return mountBoardGlobe(canvas.current);
  }, []);
  return <canvas ref={canvas} className="agent-globe board-globe" data-globe="board" aria-hidden="true" />;
}
