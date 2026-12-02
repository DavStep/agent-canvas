// Which dot-matrix plate a session's own row shows (MatrixGlyph.tsx): the plate of the state its
// word says (web/src/cardState.ts), so the two never disagree.
import type { SessionView } from '../../../shared/types.ts';
import { cardStateOf } from '../cardState.ts';
import type { MatrixState } from './MatrixGlyph.tsx';

export function matrixStateOf(s: Parameters<typeof cardStateOf>[0] & Pick<SessionView, 'state' | 'need'>, now = Date.now()): MatrixState {
  return cardStateOf(s, now).plate;
}
