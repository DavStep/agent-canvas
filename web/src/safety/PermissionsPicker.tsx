import type { ModeOption, SessionProvider } from '../../../shared/chat.ts';
import { isTurboMode, safetyTruth, type SafetyLevel } from '../../../shared/safety.ts';
import { Picker } from '../chat/Picker.tsx';
import { useTurboGate } from './turbo.tsx';

interface Props {
  provider: SessionProvider;
  modes: ModeOption[];
  mode: string | null;
  level?: SafetyLevel;
  own?: string | null;
  disabled: boolean;
  push?: boolean;
  onMode(mode: string): void;
  onSafety(level: SafetyLevel): void;
}

export function PermissionsPicker({ provider, modes, mode, level, own, disabled, push, onMode, onSafety }: Props) {
  const gate = useTurboGate();
  if (!level) return modes.length > 0 && <Picker label="Permissions" value={mode ?? ''} options={modes}
    disabled={disabled} push={push} onChange={onMode} />;

  // ACP agents define their own workflow modes independently of the permissions Canvas enforces.
  const agentModes = provider === 'acp' && modes.length > 0;
  const hasPresets = provider !== 'acp' && modes.length > 0;
  const strictMode = mode === 'plan' || mode === 'read-only' ? modes.find(m => m.id === mode)?.label : null;
  const strict = { id: 'strict', label: strictMode && hasPresets ? `Strict (${strictMode})` : 'Strict' };
  const options = hasPresets
    ? [strict, ...modes.map(m => isTurboMode(provider, m.id) ? { ...m, label: 'Full access' } : m)]
    : [strict, { id: 'auto', label: 'Auto' }, { id: 'turbo', label: 'Full access' }];
  const value = hasPresets && level !== 'strict' ? mode ?? 'auto' : level;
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
    {agentModes && <Picker label="Agent mode" value={mode ?? ''} options={modes} onChange={onMode} disabled={disabled} push={push} />}
    <Picker label="Permissions" title={tip} value={value} options={options} disabled={disabled} push={push && !agentModes}
      onChange={id => { void pick(id); }} />
    {gate.dialog}
  </>;
}
