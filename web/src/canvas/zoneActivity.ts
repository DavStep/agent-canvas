import type { Layout, SessionView } from '../../../shared/types.ts';
import { zoneIdFor } from '../../../shared/layoutOps.ts';

/** The sessions working right now: all of them, and by the zone each belongs to. */
export interface ZoneActivity {
  working: readonly SessionView[];
  byZone: ReadonlyMap<string, readonly SessionView[]>;
}

/**
 * The one count of who is working, for the top bar, both zone pickers and the zones' tabs. Read once
 * per snapshot from the real, unarchived sessions, never from the cards a zone draws: those leave
 * out a project's other orchestrators and add planned and starting cards.
 */
export function zoneActivity(sessions: readonly SessionView[] | null, layout: Layout | null): ZoneActivity {
  const working = new Map<string, SessionView>();
  for (const s of sessions ?? []) if (s.state === 'working') working.set(s.id, s);
  const byZone = new Map<string, SessionView[]>();
  if (layout) for (const s of working.values()) {
    const id = zoneIdFor(s, layout);
    const list = byZone.get(id);
    if (list) list.push(s); else byZone.set(id, [s]);
  }
  return { working: [...working.values()], byZone };
}
