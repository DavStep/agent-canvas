import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Plate } from '../../micro/MatrixGlyph.tsx';
import { Icon } from './Icon.tsx';

const grid = { n: 3, pitch: 5, r: 1.75 };
const lit = [0, 1, 2, 3, 4, 5, 6, 7, 8];

type Props = {
  label: string;
  pages: ReactNode[];
  names: string[];
  initialPage?: number;
  onPageChange?(index: number): void;
};

/** Native scroll snap handles trackpads and touch. Keys and buttons jump immediately, also with Reduce Motion. */
export function Carousel({ label, pages, names, initialPage = 0, onPageChange }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const last = pages.length - 1;
  const [selected, setSelected] = useState(initialPage);
  const page = Math.min(selected, last);
  const dotCount = Math.min(5, pages.length);
  const firstDot = Math.max(0, Math.min(page - 2, pages.length - dotCount));

  // Restore the row after switching back from the table. Native re-snapping preserves it on resize.
  useLayoutEffect(() => {
    const rail = track.current;
    if (rail) rail.scrollLeft = rail.clientWidth * page;
  }, [page]);

  function select(index: number) {
    const next = Math.min(last, Math.max(0, index));
    setSelected(next);
    onPageChange?.(next);
  }
  function keyDown(event: KeyboardEvent<HTMLElement>) {
    // Embedded widgets and links keep their own keyboard controls.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
    if (event.target !== track.current && !(event.target as Element).closest('.wk-carousel-nav')) return;
    const to = { ArrowLeft: page - 1, ArrowRight: page + 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    select(to);
    track.current?.focus({ preventScroll: true });
  }

  return <section className="wk-carousel" aria-roledescription="carousel" aria-label={label} onKeyDown={keyDown}>
    <div className="wk-carousel-track" ref={track} tabIndex={0} role="group" aria-label={label + ', use left and right arrows'}
      onScrollEnd={event => {
        const rail = event.currentTarget;
        if (rail.clientWidth) select(Math.round(rail.scrollLeft / (rail.scrollWidth / pages.length)));
      }}>
      {pages.map((content, i) => <div key={i} className="wk-carousel-slide" role="group" aria-roledescription="slide"
        aria-label={names[i] || 'Row ' + (i + 1)} inert={i !== page}>{content}</div>)}
    </div>
    <div className="wk-carousel-nav">
      <div className="wk-carousel-dots">{Array.from({ length: dotCount }, (_, offset) => {
        const i = firstDot + offset;
        return <button key={i} type="button" aria-label={`Go to ${i + 1}: ${names[i]}`} aria-current={i === page || undefined}
          onClick={() => select(i)}><Plate grid={grid} variant="page-dot" lit={i === page ? lit : [4]} /></button>;
      })}</div>
      <span className="wk-carousel-count" role="status" aria-atomic="true">{page + 1} / {pages.length}</span>
      <button type="button" aria-label="Previous card" aria-disabled={page === 0} onClick={() => select(page - 1)}><Icon name="previous" /></button>
      <button type="button" aria-label="Next card" aria-disabled={page === last} onClick={() => select(page + 1)}><Icon name="next" /></button>
    </div>
  </section>;
}
