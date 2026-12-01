// A state drawn as a 5 × 5 dot-matrix plate: every dot of the grid is drawn, the unlit ones
// faintly, so the plate reads as one instrument whatever is lit. See docs/motion.md,
// "Micrographics". The shape carries the state with motion off; colour comes from the state class.
import { memo, type CSSProperties } from 'react';

export type MatrixState = 'working' | 'needs' | 'done' | 'interrupted' | 'idle';

const PITCH = 3;
const R = 1.1;

/** Lit cells per state, as row * 5 + column. Working's ring is in walking order (clockwise from the top left). */
export const MATRIX_CELLS: Record<MatrixState, readonly number[]> = {
  // A ring round the centre; one bright dot walks it while the session works.
  working: [6, 7, 8, 13, 18, 17, 16, 11],
  // "!": a stem and its point.
  needs: [2, 7, 12, 22],
  // A tick, low left to high right.
  done: [10, 16, 12, 8, 4],
  // "×".
  interrupted: [6, 8, 12, 16, 18],
  // One dot at rest in the middle.
  idle: [12],
};

export type MatrixProvider = 'codex' | 'claude' | 'dot';

const PROVIDER_CELLS: Record<MatrixProvider, readonly number[]> = {
  // Sebastian's terminal face, >_.
  codex: [0, 6, 12, 16, 20, 23, 24],
  // Clawd's broad head, two eye holes, outstretched arms and short legs.
  claude: [1, 2, 3, 5, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 21, 23],
  // A single round dot made of five lights.
  dot: [7, 11, 12, 13, 17],
};

export const MatrixGlyph = memo(function MatrixGlyph({ state }: { state: MatrixState }) {
  return <Plate lit={MATRIX_CELLS[state]} variant={`is-${state}`} />;
});

export const ProviderGlyph = memo(function ProviderGlyph({ provider }: { provider: MatrixProvider }) {
  return <Plate lit={PROVIDER_CELLS[provider]} variant={`mx-${provider}`} />;
});

function Plate({ lit, variant }: { lit: readonly number[]; variant: string }) {
  return (
    <svg className={`mx ${variant}`} width={15} height={15} viewBox="0 0 15 15" aria-hidden="true">
      {Array.from({ length: 25 }, (_, i) => {
        const k = lit.indexOf(i);
        return <circle key={i} cx={(i % 5) * PITCH + 1.5} cy={Math.floor(i / 5) * PITCH + 1.5} r={R}
          className={k < 0 ? undefined : 'on'} style={k < 0 ? undefined : { '--k': k } as CSSProperties} />;
      })}
    </svg>
  );
}
