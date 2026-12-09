import type { ModeOption, SessionProvider } from '../../../shared/chat.ts';
import { isTurboMode, safetyTruth, type SafetyLevel } from '../../../shared/safety.ts';
import { Picker } from '../chat/Picker.tsx';
import { useTurboGate } from './turbo.tsx';
import { SafetyIcon } from './SafetyIcon.tsx';

interface Props {
  provider: SessionProvider;
  modes: ModeOption[];
  mode: string | null;
  level?: SafetyLevel;
  own?: string | null;
  /** The pick waits for the next turn (ChatState.modeNext): the running turn cannot take it up. */
  next?: { allowing: boolean } | null;
  inheritAgentMode?(): void;
  disabled: boolean;
  push?: boolean;
  /** One chip, its level's icon in place of the word "Permissions", and no separate ACP agent-mode chip (New session's foot). */
  compact?: boolean;
  onMode(mode: string): void;
  onSafety(level: SafetyLevel): void;
}

export function PermissionsPicker({ provider, modes, mode, level, own, next, inheritAgentMode, disabled, push, compact, onMode, onSafety }: Props) {
  const gate = useTurboGate();
  // The menu never claims a mode the turn is not running under: a pick that waits says so.
  const waits = next ? { note: 'next turn', title: nextTurnTip(provider, next.allowing) } : null;
  if (!level) return modes.length > 0 && <Picker label="Permissions" value={mode ?? ''} options={modes}
    disabled={disabled} push={push} onChange={onMode} note={waits?.note} title={waits?.title} />;

  // ACP agents define their own workflow modes independently of the permissions Canvas enforces.
  const acp = provider === 'acp';
  const agentModes = acp && modes.length > 0;
  const hasPresets = provider !== 'acp' && modes.length > 0;
  const strictMode = mode === 'plan' || mode === 'read-only' ? modes.find(m => m.id === mode)?.label : null;
  const strict = { id: 'strict', label: strictMode && hasPresets ? `Strict (${strictMode})` : 'Strict' };
  const options = hasPresets
    ? [strict, ...modes.map(m => isTurboMode(provider, m.id) ? { ...m, label: 'Full access' } : m)]
    : [strict, { id: 'auto', label: 'Auto' }, { id: 'turbo', label: 'Full access' }];
  const value = hasPresets && level !== 'strict' ? mode ?? '' : level;
  const agentOptions = inheritAgentMode ? [{ id: '', label: 'Provider default' }, ...modes] : modes;
  const modeLabel = modes.find(m => m.id === mode)?.label;
  const agentValue = modeLabel ?? (inheritAgentMode && !mode && agentModes ? 'Provider default' : inheritAgentMode ? 'At start' : 'Not reported');
  const safetyLabel = acp ? 'Canvas safety' : 'Permissions';
  const agentHint = modes.find(m => m.id === mode)?.description ?? (inheritAgentMode && !mode ? 'Use the mode the agent reports when this session starts.' : undefined);
  const pick = async (id: string) => {
    if (id === 'strict') return onSafety('strict');
    if (id === 'turbo' || isTurboMode(provider, id)) {
      if (level === 'turbo' || await gate.confirm()) onSafety('turbo');
    } else if (hasPresets) onMode(id);
    else onSafety('auto');
  };
  // A resumed Codex thread may inherit full filesystem access with its own approval policy.
  const tip = provider === 'codex' && level === 'auto' && mode === 'full-access'
    ? 'Commands can access files across this Mac and use the network.'
    : safetyTruth(provider, level, { mode, own }).summary;
  return <>
    {acp && !compact && (agentModes || inheritAgentMode) && <Picker label="Agent mode" category="Agent mode" value={mode ?? ''} options={agentOptions}
      display={agentValue}
      menuHint={agentHint} title={agentHint} onChange={v => { if (v) onMode(v); else inheritAgentMode?.(); }}
      disabled={disabled || !agentModes} push={push} />}
    <Picker label={safetyLabel} category={compact ? undefined : safetyLabel} icon={compact ? <SafetyIcon level={level} /> : undefined} menuHint={acp ? tip : undefined} title={waits?.title ?? tip} note={waits?.note} value={value} options={options} disabled={disabled} push={push && (compact || !agentModes)}
      onChange={id => { void pick(id); }} />
    {gate.dialog}
  </>;
}

/** Why a pick shows "next turn", and what happens until then. */
export function nextTurnTip(provider: SessionProvider, allowing: boolean): string {
  const who = provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : 'The agent';
  return allowing
    ? `${who} takes this up with the next turn. Until this turn ends, Agent canvas allows what it asks for.`
    : `${who} takes this up with the next turn. The turn that is running keeps the permissions it started with.`;
}
