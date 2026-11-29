// The three levels' icons (shared/safety.ts): a shield with a tick for Strict, a plain shield for
// Auto, a bolt for Turbo. Each is always drawn beside the level's word, never alone as the only cue.
import type { SafetyLevel } from '../../../shared/safety.ts';

const SHIELD = 'M8 1.75 13 3.6v4.1c0 3-2.1 5.2-5 6.55-2.9-1.35-5-3.55-5-6.55V3.6z';

export function SafetyIcon({ level, size = 12 }: { level: SafetyLevel; size?: number }) {
  return (
    <svg className={`sf-icon is-${level}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {level === 'turbo' ? <path d="M9.1 1.75 3.75 9.1h3.6l-.9 5.15L11.9 6.9H8.3z" />
        : level === 'strict' ? <><path d={SHIELD} /><path d="M5.8 8.05 7.4 9.6l2.85-3.1" /></>
          : <path d={SHIELD} />}
    </svg>
  );
}

/** A tick (enforced) or an open ring (not enforced) before a line of what a level does. */
export function HeldMark({ held }: { held: boolean }) {
  return (
    <svg className={`sf-mark ${held ? 'is-held' : 'is-open'}`} width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      {held ? <path d="M3.5 8.4 6.6 11.4 12.6 4.9" /> : <circle cx="8" cy="8" r="4.25" />}
    </svg>
  );
}
