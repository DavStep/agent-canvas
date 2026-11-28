// Which sessions a filter or a bound widget means, read from the live snapshot.
import { attentionOf, needsOwner } from '../../../shared/attention.ts';
import type { Layout, SessionView } from '../../../shared/types.ts';

export type SessionFilter = { state?: string | null; zone?: string | null; query?: string | null };

/** The zone a session's card is drawn in. */
export const zoneOf = (s: SessionView, layout: Layout | null): string => layout?.assignments[s.id] ?? `folder:${s.folder}`;

export function stateMatches(s: SessionView, state: string): boolean {
  switch (state) {
    case 'needs_you': return needsOwner(s);
    case 'interrupted': return s.interruption !== undefined;
    case 'working': return s.state === 'working';
    case 'done': return attentionOf(s) === 'done';
    case 'idle': return s.state === 'idle' && s.interruption === undefined;
    default: return false;
  }
}

export function matchSessions(sessions: readonly SessionView[], layout: Layout | null, f: SessionFilter): SessionView[] {
  const q = f.query?.trim().toLowerCase() ?? '';
  return sessions.filter((s) => (!f.state || stateMatches(s, f.state))
    && (!f.zone || zoneOf(s, layout) === f.zone)
    && (!q || (s.name ?? '').toLowerCase().includes(q)));
}

/** How a session's state reads in a row, and its tone. */
export function stateLine(s: SessionView): { word: string; tone: 'ok' | 'warn' | 'error' | 'busy' | 'idle' } {
  if (s.interruption) return { word: s.interruption.kind === 'limit' ? 'Cut off by a limit' : 'Cut off', tone: 'error' };
  if (needsOwner(s)) return { word: s.need === 'permission' ? 'Wants permission' : s.need === 'question' ? 'Has a question' : 'Needs you', tone: 'warn' };
  if (attentionOf(s) === 'done') return { word: 'Done', tone: 'ok' };
  if (s.state === 'working') return { word: 'Working', tone: 'busy' };
  return { word: 'Idle', tone: 'idle' };
}
