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
  /** One chip: no separate ACP agent-mode chip (New session's foot). */
  compact?: boolean;
  /** Claude Code's ACP adapter: its modes are permission modes, so they share one chip with the level. */
  claudeModes?: boolean;
  onMode(mode: string): void;
  onSafety(level: SafetyLevel): void;
}

export function PermissionsPicker({ provider, modes, mode, level, own, next, inheritAgentMode, disabled, push, compact, claudeModes, onMode, onSafety }: Props) {
  const gate = useTurboGate();
  // The menu never claims a mode the turn is not running under: a pick that waits says so.
  const waits = next ? { note: 'next turn', title: nextTurnTip(provider, next.allowing) } : null;
  if (!level) return modes.length > 0 && <Picker label="Permissions" value={mode ?? ''} options={modes}
    disabled={disabled} push={push} onChange={onMode} note={waits?.note} title={waits?.title} />;

  // ACP agents define their own workflow modes independently of the permissions Canvas enforces.
  const acp = provider === 'acp';
  const agentModes = acp && modes.length > 0;
  const hasPresets = provider !== 'acp' && modes.length > 0;
  // Claude's Manual, Accept edits, Plan and Auto sit with Strict and Full access in one Permissions chip.
  const merged = acp && !!claudeModes && !compact && modes.length > 0;
  const strictMode = mode === 'plan' || mode === 'read-only' ? modes.find(m => m.id === mode)?.label : null;
  const strict = { id: 'strict', label: strictMode && (hasPresets || merged) ? `Strict (${strictMode})` : 'Strict' };
  const options = hasPresets
    ? [strict, ...modes.map(m => isTurboMode(provider, m.id) ? { ...m, label: 'Full access' } : m)]
    : [strict, { id: 'auto', label: 'Auto' }, { id: 'turbo', label: 'Full access' }];
  const value = hasPresets && level !== 'strict' ? mode ?? '' : level;
  const agentOptions = inheritAgentMode ? [{ id: '', label: 'Provider default' }, ...modes] : modes;
  const modeLabel = modes.find(m => m.id === mode)?.label;
  const agentValue = modeLabel ?? (inheritAgentMode && !mode && agentModes ? 'Provider default' : inheritAgentMode ? 'At start' : 'Not reported');
  const safetyLabel = acp ? 'Canvas safety' : 'Permissions';
  const agentHint = modes.find(m => m.id === mode)?.description ?? (inheritAgentMode && !mode ? 'Use the mode the agent reports when this session starts.' : undefined);
  const levelLabel = options.find(o => o.id === value)?.label ?? level;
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
  if (merged) {
    const rows = modes.filter(m => m.id !== BYPASS);
    const mergedOptions = [strict, ...rows, { id: 'turbo', label: 'Full access' }];
    const mergedValue = level === 'strict' || level === 'turbo' ? level : mode ?? '';
    const mergedLabel = level === 'strict' ? strict.label : level === 'turbo' ? 'Full access' : modeLabel ?? 'Auto';
    const bypass = modes.some(m => m.id === BYPASS);
    const pickMerged = async (id: string) => {
      if (id === 'strict') {
        // Bypass never asks, so Strict would govern nothing Claude does itself: it goes back to Manual.
        if (mode === BYPASS && modes.some(m => m.id === 'default')) onMode('default');
        return onSafety('strict');
      }
      if (id === 'turbo') {
        if (level !== 'turbo' && !await gate.confirm()) return;
        onSafety('turbo');
        if (bypass && mode !== BYPASS) onMode(BYPASS);
        return;
      }
      onMode(id);
      if (level !== 'auto') onSafety('auto');
    };
    const hint = level === 'auto' ? agentHint : undefined;
    return <>
      <Picker label="Permissions" icon={<SafetyIcon level={level} />} display={mergedLabel}
        title={`Permissions: ${mergedLabel}. ${waits?.title ?? [hint, tip].filter(Boolean).join(' ')}`} note={waits?.note}
        description={waits ? `${waits.note}. ${waits.title}` : undefined} value={mergedValue} options={mergedOptions} disabled={disabled} push={push}
        onChange={id => { void pickMerged(id); }} />
      {gate.dialog}
    </>;
  }
  // Each chip shows an icon in place of its name; the name, the value and what it means are in the tooltip.
  return <>
    {acp && !compact && (agentModes || inheritAgentMode) && <Picker label="Agent mode" icon={<AgentModeIcon />} value={mode ?? ''} options={agentOptions}
      display={agentValue}
      menuHint={agentHint} title={`Agent mode: ${agentValue}${agentHint ? `. ${agentHint}` : ''}`} onChange={v => { if (v) onMode(v); else inheritAgentMode?.(); }}
      disabled={disabled || !agentModes} push={push} />}
    <Picker label={safetyLabel} icon={<SafetyIcon level={level} />} title={`${safetyLabel}: ${levelLabel}. ${waits?.title ?? tip}`} note={waits?.note} description={waits ? `${waits.note}. ${waits.title}` : undefined} value={value} options={options} disabled={disabled} push={push && (compact || !agentModes)}
      onChange={id => { void pick(id); }} />
    {gate.dialog}
  </>;
}

/** Claude Code's prompt-free mode: Full access in the merged chip, not a row of its own. */
const BYPASS = 'bypassPermissions';

/** The ACP agent-mode chip's mark: two sliders, so it never reads as the safety shield beside it. */
function AgentModeIcon() {
  return (
    <svg className="cp-mode-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 5h6.5M12.5 5h1M2.5 11h1M7 11h6.5" /><circle cx="10.75" cy="5" r="1.75" /><circle cx="5.25" cy="11" r="1.75" />
    </svg>
  );
}

/** Why a pick shows "next turn", and what happens until then. */
export function nextTurnTip(provider: SessionProvider, allowing: boolean): string {
  const who = provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : 'The agent';
  return allowing
    ? `${who} takes this up with the next turn. Until this turn ends, Agent canvas allows what it asks for.`
    : `${who} takes this up with the next turn. The turn that is running keeps the permissions it started with.`;
}
