// The hidden page the main process draws a design board on for a screenshot (electron/design.ts):
// it is given the board, draws the layer or the whole board with Layer at the asked scale, waits
// for images and fonts, and says when it is ready to capture. It reads nothing itself.
import { useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { absolute, extentOf, sizeOf } from '../../../shared/designBoard.ts';
import type { MindBoard } from '../../../shared/mindBoards.ts';
import { Layer, layerContext } from './Layers.tsx';

export interface RenderJob { root: string; board: MindBoard; node?: string; scale: number }

/** The area a job draws, in board units. */
export function renderBounds(job: RenderJob): { x: number; y: number; w: number; h: number } {
  const byId = new Map(job.board.nodes.map(n => [n.id, n]));
  const n = job.node ? byId.get(job.node) : undefined;
  if (n) { const at = absolute(n, byId), s = sizeOf(n); return { ...at, w: s.w, h: s.h }; }
  const e = extentOf(job.board.nodes);
  return { x: 0, y: 0, ...e };
}

function Page({ job, done }: { job: RenderJob; done(): void }) {
  const ctx = layerContext(job.root, job.board);
  const b = renderBounds(job);
  const target = job.node ? ctx.byId.get(job.node) : undefined;
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    void (async () => {
      const images = [...document.querySelectorAll('img')];
      await Promise.all(images.map(i => i.decode().catch(() => {})));
      await document.fonts.ready;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      setReady(true);
      done();
    })();
  }, []);
  const top = target ? [{ ...target, x: 0, y: 0 }] : job.board.nodes.filter(n => !n.parent || !ctx.byId.has(n.parent));
  return <div className="mb-plane ly-render" data-ready={ready ? '' : undefined}
    style={{ position: 'relative', width: b.w, height: b.h, transform: `scale(${job.scale})`, transformOrigin: '0 0' }}>
    {top.map(n => <Layer key={n.id} n={n} ctx={ctx} />)}
  </div>;
}

/** Called by the main process with the job; resolves once the page is drawn. */
export function installDesignRender(el: HTMLElement): void {
  const root = createRoot(el);
  (window as unknown as { renderDesign(job: RenderJob): Promise<{ w: number; h: number }> }).renderDesign = job => new Promise(resolve => {
    const b = renderBounds(job);
    document.documentElement.classList.add('design-render');
    root.render(<Page job={job} done={() => resolve({ w: Math.ceil(b.w * job.scale), h: Math.ceil(b.h * job.scale) })} />);
  });
}
