// A state drawn as a 5 × 5 dot-matrix plate: every dot of the grid is drawn, the unlit ones
// faintly, so the plate reads as one instrument whatever is lit. See docs/motion.md,
// "Micrographics". The shape carries the state with motion off; colour comes from the state class,
// the size from --mx-size (theme.css), the same for every plate in the app. Each state has its own
// short motion (motion.css): only "still going" and "waiting on you" loop, the calm ones play once
// and hold a still frame.
import { memo, type CSSProperties } from 'react';

export type MatrixState = 'working' | 'needs' | 'approval' | 'question' | 'answered' | 'done' | 'look' | 'interrupted' | 'idle';

const PITCH = 3;
const R = 1.25;

/** Lit cells per state, as row * 5 + column, in drawing order (the order they switch on). */
export const MATRIX_CELLS: Record<MatrixState, readonly number[]> = {
  // A ring round the centre; one bright dot walks it while the session works.
  working: [6, 7, 8, 13, 18, 17, 16, 11],
  // "!": a stem and its point (stopped on the owner: a terminal prompt, or any other need).
  needs: [2, 7, 12, 22],
  // A shield (asks permission), drawn round from its top left, with its seal in the middle.
  approval: [0, 1, 2, 3, 4, 9, 14, 18, 22, 16, 10, 5, 12],
  // "?": the hook, then its point.
  question: [1, 2, 3, 9, 13, 17, 22],
  // A speech bubble with its tail at the lower left: a reply that answers the owner.
  answered: [1, 2, 3, 9, 14, 18, 17, 16, 20, 10, 5],
  // A tick, low left to high right.
  done: [10, 16, 12, 8, 4],
  // A diamond round a centre dot: something made to look at.
  look: [2, 8, 14, 18, 22, 16, 10, 6, 12],
  // "×".
  interrupted: [6, 8, 12, 16, 18],
  // One dot at rest in the middle.
  idle: [12],
};

/** The cell a state's own motion picks out: the seal, the question's point, the target's centre. */
export const MATRIX_CORE: Partial<Record<MatrixState, number>> = { approval: 12, question: 22, look: 12 };

export const MatrixGlyph = memo(function MatrixGlyph({ state }: { state: MatrixState }) {
  const lit = MATRIX_CELLS[state];
  const core = MATRIX_CORE[state];
  return (
    <svg className={`mx is-${state}`} width={15} height={15} viewBox="0 0 15 15" aria-hidden="true">
      {Array.from({ length: 25 }, (_, i) => {
        const k = lit.indexOf(i);
        // --d: the cell's diagonal (row + column), for a motion that sweeps the whole plate.
        const d = Math.floor(i / 5) + (i % 5);
        return <circle key={i} cx={(i % 5) * PITCH + 1.5} cy={Math.floor(i / 5) * PITCH + 1.5} r={R}
          className={k < 0 ? undefined : i === core ? 'on core' : 'on'}
          style={(k < 0 ? { '--d': d } : { '--d': d, '--k': k }) as unknown as CSSProperties} />;
      })}
    </svg>
  );
});
