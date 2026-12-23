// Small marks drawn as dot-matrix plates: every dot of the grid is drawn, the unlit ones faintly,
// so a plate reads as one instrument whatever is lit. See docs/motion.md, "Micrographics". Colour
// comes from the variant class. Each state has its own short motion (motion.css): only "still
// going" and "waiting on you" loop, the calm ones play once and hold a still frame.
import { memo, type CSSProperties } from 'react';

export type MatrixState = 'working' | 'needs' | 'answered' | 'done' | 'unchecked' | 'look' | 'interrupted' | 'idle';

/** A state is a 3 × 3 plate of large dots, so it reads at list size (the owner's pick). */
const STATE_GRID = { n: 3, pitch: 5, r: 1.75 } as const;
/** A provider's character needs more cells: 5 × 5 finer dots. */
const PROVIDER_GRID = { n: 5, pitch: 3, r: 1.1 } as const;

const FULL_PLATE = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

/** Lit cells per state, as row * 3 + column. Working's ring is in walking order (clockwise from the top left). */
export const MATRIX_CELLS: Record<MatrixState, readonly number[]> = {
  // The outer ring; one bright dot circles it with a trail while the session works.
  working: [0, 1, 2, 5, 8, 7, 6, 3],
  // The whole plate, amber: the loudest mark.
  needs: FULL_PLATE,
  // The whole plate in the answered ink: a reply that answers the owner.
  answered: FULL_PLATE,
  // The whole plate, green.
  done: FULL_PLATE,
  // Finished without verification: the same steady plate, in warning amber.
  unchecked: FULL_PLATE,
  // The whole plate in the look ink: something made to look at; its centre winks.
  look: FULL_PLATE,
  // "×".
  interrupted: [0, 2, 4, 6, 8],
  // One dot at rest in the middle.
  idle: [4],
};

/** The cell a state's own motion picks out: the centre of the plate to look at. */
export const MATRIX_CORE: Partial<Record<MatrixState, number>> = { look: 4 };

export type MatrixProvider = 'codex' | 'claude' | 'dot';

const PROVIDER_CELLS: Record<MatrixProvider, readonly number[]> = {
  // Sebastian's terminal face, >_.
  codex: [0, 6, 12, 16, 20, 23, 24],
  // Clawd's broad head, two eye holes, outstretched arms and short legs.
  claude: [1, 2, 3, 5, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 21, 23],
  // A single round dot made of five lights.
  dot: [7, 11, 12, 13, 17],
};

/** `tone="needs"` draws the plate in the needs-you amber while it keeps its state's shape and motion:
    the working ring in amber is "waiting for you" on the chat's approval card.
    `quiet` draws the plate unlit (every dot faint, nothing moving): a count at zero.
    `still` holds the working ring lit without its circling dot: one of many counts in a list. */
export const MatrixGlyph = memo(function MatrixGlyph({ state, tone, quiet = false, still = false }: { state: MatrixState; tone?: 'needs'; quiet?: boolean; still?: boolean }) {
  return <Plate state={state} grid={STATE_GRID} lit={quiet ? NONE : MATRIX_CELLS[state]} variant={`is-${state}${tone ? ` tone-${tone}` : ''}${quiet ? ' is-quiet' : ''}${still ? ' is-still' : ''}`} still={still} core={quiet ? undefined : MATRIX_CORE[state]} />;
});
const NONE: readonly number[] = [];

export const ProviderGlyph = memo(function ProviderGlyph({ provider }: { provider: MatrixProvider }) {
  return <Plate grid={PROVIDER_GRID} lit={PROVIDER_CELLS[provider]} variant={`mx-${provider}`} />;
});

export function Plate({ grid: { n, pitch, r }, lit, variant, core, state, still }: { state?: MatrixState; still?: boolean; grid: { n: number; pitch: number; r: number }; lit: readonly number[]; variant: string; core?: number }) {
  return (
    <svg className={`mx ${variant}`} data-state={state} width={15} height={15} viewBox="0 0 15 15" aria-hidden="true">
      {state === 'working' && !still && lit.length > 0 && <svg className="mx-ring" width="15" height="15" overflow="hidden"><rect width="120" height="15" /></svg>}
      {Array.from({ length: n * n }, (_, i) => {
        const k = lit.indexOf(i);
        // --d: the cell's diagonal (row + column), for a motion that sweeps the plate corner to corner.
        const d = Math.floor(i / n) + (i % n);
        return <circle key={i} cx={(i % n) * pitch + pitch / 2} cy={Math.floor(i / n) * pitch + pitch / 2} r={r}
          className={k < 0 ? undefined : i === core ? 'on core' : 'on'}
          style={(k < 0 ? { '--d': d } : { '--d': d, '--k': k }) as unknown as CSSProperties} />;
      })}
    </svg>
  );
}
