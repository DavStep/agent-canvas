// The session card's slots for small extras other features add, so each is one line here and not
// a prop on Card. `CardExtras` sits beside the card's age (a badge: a schedule's clock, a safety
// mode); `CardExtraRows` sits under the card's body (the artifacts strip). An extra draws nothing
// when it has nothing to say, reads the board's shared `now`, and keeps no timer of its own, so
// the board stays smooth.
import type { SessionView } from '../../../shared/types.ts';
import { CardArtifacts } from '../artifacts/ArtifactStrip.tsx';

/** Small badges beside the card's age. */
export function CardExtras(_props: { session: SessionView; now: number }) {
  return <></>;
}

/** Rows under the card's body. */
export function CardExtraRows({ session }: { session: SessionView; now: number }) {
  return <>
    <CardArtifacts sessionId={session.id} />
  </>;
}
