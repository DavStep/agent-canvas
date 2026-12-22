import type { ModeOption, SessionProvider } from '../../../shared/chat.ts';
import { isSafetyLevel, permissionOptions as options, permissionSelection, projectApprovalHint, safetyTruth, type SafetyLevel } from '../../../shared/safety.ts';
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
  /** One chip: no separate ACP agent-mode chip (New session's foot). */
  compact?: boolean;
  /** Named logins have permission presets, not independent workflow modes. */
  adapter?: 'claude' | 'codex' | null;
  onMode(mode: string): void;
  onSafety(level: SafetyLevel): void;
}

export function PermissionsPicker({ provider, modes, mode, level, own, next, inheritAgentMode, disabled, push, compact, adapter, onMode, onSafety }: Props) {
  const gate = useTurboGate();
  if (!level) return null; // Coordinators have no owner-selectable safety level.
  const workflow = provider === 'acp' && !adapter;
  const separate = workflow && !compact && (modes.length > 0 || inheritAgentMode);
  const selected = modes.find(m => m.id === mode);
  const agentOptions = inheritAgentMode ? [{ id: '', label: 'Provider default' }, ...modes] : modes;
  const agentValue = selected?.label ?? (inheritAgentMode ? mode ? 'At start' : 'Provider default' : 'Not reported');
  const label = workflow ? 'Canvas safety' : 'Permissions';
  const { value, display, inherited } = permissionSelection(provider, level, mode, adapter, selected?.label);
  const tip = inherited ? 'The provider has full access. Select Auto to restore the safer preset. ' + projectApprovalHint
    : safetyTruth(provider, level, { mode, own }).summary;
  const hint = adapter && selected ? `${selected.label}. ${tip}` : tip;
  const pick = async (id: string) => {
    if (!isSafetyLevel(id)) return;
    if (id === 'turbo' && (level === 'turbo' || !await gate.confirm())) return;
    onSafety(id);
  };
  return <>
    {separate && <Picker label="Agent mode" icon={<AgentModeIcon />} value={mode ?? ''} options={agentOptions}
      display={agentValue} menuHint={selected?.description} title={`Agent mode: ${agentValue}`}
      onChange={v => { if (v) onMode(v); else inheritAgentMode?.(); }} disabled={disabled || !modes.length} push={push} />}
    <Picker label={label} icon={<SafetyIcon level={value} />} display={display}
      title={`${label}: ${display}. ${hint}`} nextTurn={next ? nextTurnTip(provider, display, next.allowing) : undefined}
      menuHint={value === 'turbo' ? projectApprovalHint : undefined}
      value={value} options={options}
      disabled={disabled} push={push && !separate} onChange={id => { void pick(id); }} />
    {gate.dialog}
  </>;
}

/** The ACP agent-mode chip's mark: two sliders, so it never reads as the safety shield beside it. */
function AgentModeIcon() {
  return (
    <svg className="cp-mode-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 5h6.5M12.5 5h1M2.5 11h1M7 11h6.5" /><circle cx="10.75" cy="5" r="1.75" /><circle cx="5.25" cy="11" r="1.75" />
    </svg>
  );
}

function nextTurnTip(provider: SessionProvider, display: string, allowing: boolean): string {
  const who = provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : 'The agent';
  const interim = allowing
    ? 'Until then, Canvas allows new routine actions. Pending decisions still need you. ' + projectApprovalHint
    : 'This turn keeps its original permissions.';
  return `${who} switches to ${display} next turn. ${interim}`;
}

/** Same levels, labels and icons as the composer. Inheritance is a Settings
 * choice only, and changing the default always needs its own confirmation. */
export function DefaultPermissionsPicker({ value, disabled, onChange }: {
  value?: SafetyLevel; disabled: boolean; onChange(value: SafetyLevel | null): void;
}) {
  const gate = useTurboGate(true);
  const pick = async (id: string) => {
    if (id === 'inherit') { onChange(null); return; }
    if (!isSafetyLevel(id) || id === value) return;
    if (id === 'turbo' && !await gate.confirm()) return;
    onChange(id);
  };
  return <>
    <Picker label="Default permissions for new chats" icon={value && <SafetyIcon level={value} />}
      menuHint={value === 'turbo' ? projectApprovalHint : undefined}
      value={value ?? 'inherit'} disabled={disabled} push
      options={[{ id: 'inherit', label: 'App default (Auto)' }, ...options]} onChange={id => void pick(id)} />
    {gate.dialog}
  </>;
}
