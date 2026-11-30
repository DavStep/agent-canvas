// The session card's slots for small extras other features add, so each is one line here and not
// a prop on Card. `CardExtras` sits beside the card's age: a schedule's clock badge
// (web/src/schedule), and room for more (a safety badge). `CardExtraRows` sits under the card's
// body: a workflow step's run (web/src/workflows), the artifacts strip (web/src/artifacts). Each extra draws nothing when it has nothing to
// say, reads the board's shared `now`, and keeps no timer of its own, so the board stays smooth.
import type { SessionView } from '../../../shared/types.ts';
import { CardArtifacts } from '../artifacts/ArtifactStrip.tsx';
import { SafetyBadge } from '../safety/SafetyBadge.tsx';
import { ScheduleBadge } from '../schedule/ScheduleBadge.tsx';
import { WorkflowStepRow } from '../workflows/StepRow.tsx';

/** Small badges beside the card's age. */
export function CardExtras({ session, now }: { session: SessionView; now: number }) {
  return <>
    <SafetyBadge session={session} />
    <ScheduleBadge cardId={session.id} now={now} />
  </>;
}

/** Rows under the card's body. */
export function CardExtraRows({ session }: { session: SessionView; now: number }) {
  return <>
    <WorkflowStepRow cardId={session.id} />
    <CardArtifacts sessionId={session.id} />
  </>;
}
