// The level picker of New session: Strict, Auto or Turbo as one segmented control, with one
// sentence of what the level really does for the chosen provider, and the full list (what is
// enforced, what is not, and how) one press away.
import { useId } from 'react';
import type { SessionProvider } from '../../../shared/chat.ts';
import { SAFETY_HINT, SAFETY_LABEL, SAFETY_LEVELS, safetyTruth, type SafetyLevel } from '../../../shared/safety.ts';
import { SafetyIcon } from './SafetyIcon.tsx';
import { TruthList } from './Truth.tsx';

export interface SafetyPickerProps {
  provider: SessionProvider;
  /** Who the truth is told about: "Claude", "Codex", or the ACP agent's name. */
  name: string;
  level: SafetyLevel;
  mode: string | null;
  /** The mode the provider's own configuration starts in (Codex's config.toml), when known. */
  own?: string | null;
  disabled?: boolean;
  onPick(level: SafetyLevel): void;
}

export function SafetyPicker({ provider, name, level, mode, own, disabled, onPick }: SafetyPickerProps) {
  const label = useId();
  const truth = safetyTruth(provider, level, { mode, own, ...(provider === 'acp' ? { agent: name } : {}) });
  return (
    <div className="sf-pick" data-testid="safety-picker">
      <div className="sf-pick-row">
        <span className="sf-pick-label" id={label}>Safety</span>
        <div className="ns-seg sf-seg" role="radiogroup" aria-labelledby={label}>
          {SAFETY_LEVELS.map((l) => (
            <button key={l} type="button" role="radio" aria-checked={l === level} disabled={disabled} title={SAFETY_HINT[l]}
              className={`ns-seg-btn sf-seg-btn is-${l}${l === level ? ' is-on' : ''}`} data-safety={l} onClick={() => { if (l !== level) onPick(l); }}>
              <SafetyIcon level={l} />{SAFETY_LABEL[l]}
            </button>
          ))}
        </div>
        <p className="sf-summary" data-testid="safety-summary">{truth.summary}</p>
      </div>
      <details className="sf-details">
        <summary>What {SAFETY_LABEL[level]} enforces with {name}, and what it does not</summary>
        <TruthList truth={truth} />
      </details>
    </div>
  );
}
