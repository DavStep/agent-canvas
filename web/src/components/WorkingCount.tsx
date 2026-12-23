import { memo } from 'react';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';

/** How many sessions work in a zone: the working plate, held still, and the figure. Nothing at zero.
    Hidden from screen readers; the row or header it sits on says it in its own label. */
export const WorkingCount = memo(function WorkingCount({ n, className }: { n: number; className: string }) {
  return <span className={className} aria-hidden="true">{n > 0 && <><MatrixGlyph state="working" still />{n}</>}</span>;
});

/** ", 3 working" for an accessible name; empty when nothing is. */
export const workingWords = (n: number) => n > 0 ? `, ${n} working` : '';
export const sessionWords = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;
