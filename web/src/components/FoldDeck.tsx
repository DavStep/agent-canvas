import type { SessionView } from '../../../shared/types.ts';
import { ago } from '../ago.ts';

/** "20h – 3d": how long the folded sessions have sat, newest to oldest. */
export function foldSpan(sessions: readonly Pick<SessionView, 'stateSince'>[], now: number): string {
  if (sessions.length === 0) return '';
  const times = sessions.map(s => s.stateSince);
  const newest = ago(Math.max(...times), now);
  const oldest = ago(Math.min(...times), now);
  return newest === oldest ? newest : `${newest} – ${oldest}`;
}

interface FoldDeckProps {
  /** Under the count: "older", "finished tasks". */
  noun: string;
  /** Before the span: "idle" for older sessions, "finished" for tasks. */
  spanWord: string;
  sessions: readonly SessionView[];
  open: boolean;
  now: number;
  title?: string;
  /** data-folded-ids / data-finished-ids while closed (links and Canvas find folded cards by them). */
  data: Record<string, string | undefined>;
  onToggle(): void;
}

/** A zone's folded cards as a deck: a card-sized face with the count and how long they have sat,
    and the folded cards' edges stacked under it. Open, it shrinks to a header over their cards. */
export function FoldDeck({ noun, spanWord, sessions, open, now, title, data, onToggle }: FoldDeckProps) {
  const span = foldSpan(sessions, now);
  return (
    <button type="button" className={`zone-earlier-toggle${sessions.length > 1 ? ' has-stack' : ''}`}
      aria-expanded={open} title={title} {...data}
      onPointerDown={e => e.stopPropagation()} onClick={onToggle}>
      <span className="fold-deck-n">{sessions.length}</span>
      <span className="fold-copy">
        <span className="fold-noun">{noun}</span>
        {span && <span className="fold-span">{spanWord} {span}</span>}
      </span>
      <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3l3 3-3 3" /></svg>
    </button>
  );
}
