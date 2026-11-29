// What a level really does for this provider, and what it does not: each line marked enforced
// or not enforced in words as well as by its mark, then the mechanism in the provider's own terms.
import type { SafetyTruth } from '../../../shared/safety.ts';
import { HeldMark } from './SafetyIcon.tsx';

export function TruthList({ truth }: { truth: SafetyTruth }) {
  return (
    <>
      <ul className="sf-points">
        {truth.points.map((p) => (
          <li key={p.text} className={p.held ? 'is-held' : 'is-open'}>
            <HeldMark held={p.held} />
            <span><span className="sf-sr">{p.held ? 'Enforced: ' : 'Not enforced: '}</span>{p.text}</span>
          </li>
        ))}
      </ul>
      <p className="sf-mech" title="How this level is carried out">{truth.mechanism}</p>
    </>
  );
}
