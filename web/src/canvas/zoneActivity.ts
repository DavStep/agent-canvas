import type { Layout, SessionView } from '../../../shared/types.ts';
import { zoneIdFor } from '../../../shared/layoutOps.ts';

/** A removed folder stays hidden until a session works, needs attention or changes state. */
export const backFromHidden = (s: SessionView, hiddenAt: number): boolean =>
  s.state === 'working' || s.state === 'needs_you' || s.stateSince > hiddenAt;

export function groupByZone(sessions: readonly SessionView[], layout: Layout): Map<string, SessionView[]> {
  const hidden = new Map(layout.zones.filter(z => z.kind === 'folder' && z.hiddenAt !== undefined).map(z => [z.id, z.hiddenAt!]));
  const groups = new Map<string, SessionView[]>();
  for (const s of sessions) {
    const id = zoneIdFor(s, layout);
    const hiddenAt = hidden.get(id);
    if (hiddenAt !== undefined && !backFromHidden(s, hiddenAt)) continue;
    const list = groups.get(id);
    if (list) list.push(s); else groups.set(id, [s]);
  }
  return groups;
}

export interface ZoneActivity {
  sessions: readonly SessionView[];
  working: readonly SessionView[];
  workingByZone: ReadonlyMap<string, readonly SessionView[]>;
  sessionsByZone: ReadonlyMap<string, SessionView[]>;
}

/**
 * Both numbers describe real, unarchived sessions. Board tiles omit secondary orchestrators
 * and include planned and starting cards. The focused rail uses the same membership as the counts.
 */
export function zoneActivity(sessions: readonly SessionView[] | null, layout: Layout | null): ZoneActivity {
  const unique = new Map<string, SessionView>();
  for (const s of sessions ?? []) unique.set(s.id, s);
  const all = sessions?.length === unique.size ? sessions : [...unique.values()];
  const sessionsByZone = layout ? groupByZone(all, layout) : new Map<string, SessionView[]>();
  const workingByZone = new Map<string, SessionView[]>();
  for (const [id, list] of sessionsByZone) {
    const active = list.filter(s => s.state === 'working');
    if (active.length) workingByZone.set(id, active);
  }
  return { sessions: all, working: all.filter(s => s.state === 'working'), workingByZone, sessionsByZone };
}
