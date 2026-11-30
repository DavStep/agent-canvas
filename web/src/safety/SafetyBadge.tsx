// The card's safety badge: an icon and the word for a session in Strict or Turbo. Auto stays
// quiet (nothing is drawn), so a board of ordinary sessions reads as it did before levels.
import { safetyTruth } from '../../../shared/safety.ts';
import type { SessionView } from '../../../shared/types.ts';
import { SafetyIcon } from './SafetyIcon.tsx';

export function SafetyBadge({ session }: { session: Pick<SessionView, 'safety' | 'provider' | 'acp'> }) {
  const level = session.safety;
  if (level !== 'strict' && level !== 'turbo') return null;
  const label = level === 'turbo' ? 'Full access' : 'Strict';
  const tip = `${label} · ${safetyTruth(session.provider, level, { agent: session.acp?.name }).summary}`;
  return (
    <span className={`sf-badge is-${level}`} title={tip} aria-label={`Safety: ${tip}`} data-safety-badge={level}>
      <SafetyIcon level={level} />{label}
    </span>
  );
}
