// The board's priority, read like text: the top-left card first, then along the row, then the
// next row. Pinned chats lead; then blocked, questions, answered, done, working, idle, unknown;
// within each, the one the owner last interacted with first (then the latest state change, the
// latest start). The tiers follow the word the card shows (shared/attention.ts).
import type { SessionView } from '../../shared/types.ts';
import { replyReason } from '../../shared/attention.ts';

export const TIER = { blocked: 0, question: 1, answered: 2, done: 3, working: 4, idle: 5, unknown: 6 } as const;

/** A session's place in the board's priority (TIER). No session (a linked board, a draft) is idle. */
export function boardTier(s: SessionView | undefined): number {
  if (!s) return TIER.idle;
  switch (s.state) {
    case 'needs_you': {
      if (s.need === 'question') return TIER.question;
      if (s.need !== 'reply') return TIER.blocked; // a permission, a terminal prompt, an interruption
      const why = replyReason(s);
      return why === 'blocked' ? TIER.blocked : why === 'asks' || why === 'plan' ? TIER.question
        : why === 'answered' ? TIER.answered : TIER.done;
    }
    case 'working': return TIER.working;
    case 'idle': return s.stopped ? TIER.done : TIER.idle;
    default: return TIER.unknown;
  }
}

/** When the owner last interacted with a session: opened it or wrote to it. */
export interface Interactions {
  opened?: Readonly<Record<string, number>>;
  messages?: Readonly<Record<string, number>>;
}
export const lastInteracted = (s: Pick<SessionView, 'id' | 'lastPromptAt'>, seen?: Interactions): number =>
  Math.max(seen?.opened?.[s.id] ?? 0, seen?.messages?.[s.id] ?? 0, s.lastPromptAt ?? 0);

/** The board's order (see the top of this file). Returns a new array. */
export function sortCards(sessions: readonly SessionView[], pins?: readonly string[], seen?: Interactions): SessionView[] {
  const pinned = new Set(pins);
  const facts = new Map(sessions.map(s => [s.id, { pin: pinned.has(s.id) ? 0 : 1, tier: boardTier(s), at: lastInteracted(s, seen) }]));
  return [...sessions].sort((a, b) => {
    const x = facts.get(a.id)!, y = facts.get(b.id)!;
    return x.pin - y.pin || x.tier - y.tier || y.at - x.at || b.stateSince - a.stateSince || b.startedAt - a.startedAt
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}
