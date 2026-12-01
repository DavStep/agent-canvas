// Which dot-matrix plate a session's own state shows (MatrixGlyph.tsx): the finer state than its
// group's, so a waiting row says what it waits on.
import type { SessionView } from '../../../shared/types.ts';
import { attentionOf, isAnswered } from '../briefing.ts';
import { isInterrupted } from '../../../shared/interruption.ts';
import type { MatrixState } from './MatrixGlyph.tsx';

type Facts = Parameters<typeof attentionOf>[0] & Parameters<typeof isAnswered>[0] & Parameters<typeof isInterrupted>[0];

export function matrixStateOf(s: Facts & Pick<SessionView, 'state' | 'need'>): MatrixState {
  if (isInterrupted(s)) return 'interrupted';
  if (s.state === 'working') return 'working';
  if (s.state !== 'needs_you') return 'idle';
  if (s.need === 'permission') return 'approval';
  if (s.need === 'question') return 'question';
  if (s.need !== 'reply') return 'needs';
  if (isAnswered(s)) return 'answered';
  const a = attentionOf(s);
  return a === 'look' ? 'look' : a === 'needs' ? 'question' : 'done';
}
