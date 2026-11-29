// The session card's slot for small extras other features add, beside its age: a schedule's
// clock badge (web/src/schedule), and room for more (an artifacts count, a safety badge). Each
// extra draws nothing when it has nothing to say, reads the board's shared `now`, and keeps no
// timer of its own, so the board stays smooth. Add one line here, not a prop on Card.
import type { SessionView } from '../../../shared/types.ts';
import { SafetyBadge } from '../safety/SafetyBadge.tsx';
import { ScheduleBadge } from '../schedule/ScheduleBadge.tsx';

export function CardExtras({ session, now }: { session: SessionView; now: number }) {
  return <>
    <SafetyBadge session={session} />
    <ScheduleBadge cardId={session.id} now={now} />
  </>;
}
