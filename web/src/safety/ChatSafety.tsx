// A chat's safety level in its header: a quiet shield for Auto, the icon and the word for Strict
// and Turbo. Pressing it opens the level's menu: the three levels to move between, what the
// current one really enforces for this provider, and how. Turbo goes through its one-time
// explanation (turbo.tsx), also when it is picked as a mode in the composer.
import { useCallback, useId, useState, type CSSProperties, type ReactNode } from 'react';
import type { ChatState } from '../../../shared/chat.ts';
import { levelForMode, SAFETY_HINT, SAFETY_LABEL, SAFETY_LEVELS, safetyTruth, type SafetyLevel } from '../../../shared/safety.ts';
import { SafetyIcon } from './SafetyIcon.tsx';
import { TruthList } from './Truth.tsx';
import { useTurboGate } from './turbo.tsx';

const NAMES = { claude: 'Claude', codex: 'Codex' } as const;

export interface ChatSafety {
  /** The header's control, or null for a chat with no level (the app's own coordinators). */
  control: ReactNode;
  /** Turbo's explanation while it asks: render it once, anywhere in the chat. */
  dialog: ReactNode;
  /** The composer's mode change, asked through the explanation when the mode is Turbo's. */
  setMode(mode: string): Promise<void>;
}

export function useChatSafety(opts: {
  state: Pick<ChatState, 'provider' | 'safety' | 'mode' | 'ownMode' | 'acp'> | null;
  setSafety(level: SafetyLevel): Promise<void>;
  setMode(mode: string): Promise<void>;
}): ChatSafety {
  const { state, setSafety, setMode } = opts;
  const gate = useTurboGate();
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = `sf-menu-${raw}`;
  const anchor = `--sf-menu-${raw}`;
  const [error, setError] = useState<string | null>(null);
  const level = state?.safety;
  const provider = state?.provider;
  const own = state?.ownMode ?? null;

  const pick = async (next: SafetyLevel, el: HTMLElement) => {
    if (next === level) return;
    setError(null);
    el.closest<HTMLElement>('[popover]')?.hidePopover?.();
    if (next === 'turbo' && !(await gate.confirm())) return;
    try { await setSafety(next); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  const guardedMode = useCallback(async (mode: string) => {
    const turbo = provider !== undefined && level !== undefined && level !== 'turbo' && levelForMode(provider, level, mode, own) === 'turbo';
    if (turbo && !(await gate.confirm())) return;
    await setMode(mode);
  }, [provider, level, own, gate.confirm, setMode]);

  if (!state || level === undefined || provider === undefined) return { control: null, dialog: gate.dialog, setMode: guardedMode };

  const name = provider === 'acp' ? state.acp?.name ?? 'This agent' : NAMES[provider];
  const truth = safetyTruth(provider, level, { mode: state.mode || null, own, ...(provider === 'acp' ? { agent: name } : {}) });
  const control = (
    <>
      <button type="button" className={`cs-icon sf-chip is-${level}`} popoverTarget={id} aria-haspopup="true" data-testid="chat-safety" data-safety={level}
        aria-label={`Safety: ${SAFETY_LABEL[level]}`} title={`Safety: ${SAFETY_LABEL[level]}. ${truth.summary}`} style={{ anchorName: anchor } as CSSProperties}>
        <SafetyIcon level={level} size={14} />{level !== 'auto' && <span>{SAFETY_LABEL[level]}</span>}
      </button>
      <div id={id} popover="auto" className="cs-menu is-end sf-menu" aria-label="Safety" style={{ positionAnchor: anchor } as CSSProperties}>
        <p className="cs-menu-label">Safety for this session</p>
        <div className="cs-menu-list" role="group" aria-label="Level">
          {SAFETY_LEVELS.map((l) => (
            <button key={l} type="button" role="menuitemradio" aria-checked={l === level} className={`cs-menu-item sf-level is-${l}${l === level ? ' is-current' : ''}`}
              data-safety={l} onClick={(e) => { void pick(l, e.currentTarget); }}>
              <SafetyIcon level={l} size={14} />
              <span className="name">{SAFETY_LABEL[l]}</span>
              <span className="sf-level-hint">{SAFETY_HINT[l]}</span>
            </button>
          ))}
        </div>
        {error !== null && <p className="sf-error" role="alert">{error}</p>}
        <p className="cs-menu-label">{SAFETY_LABEL[level]} with {name}</p>
        <div className="sf-menu-truth" data-testid="safety-truth"><TruthList truth={truth} /></div>
      </div>
    </>
  );
  return { control, dialog: gate.dialog, setMode: guardedMode };
}
