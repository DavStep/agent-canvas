import type { SafetyLevel } from '../../../shared/safety.ts';

// Use the adapter mode ids offered by this session after model selection.
// Preserve a more restrictive legacy selection.
export function permissionMode(provider: 'claude' | 'codex', level: SafetyLevel, offered: readonly string[],
  current: string, leavingStrict = false): string {
  const claude = provider === 'claude';
  const full = claude ? ['bypassPermissions'] : ['agent-full-access', 'full-access'];
  const strict = claude ? ['default', 'ask', 'plan'] : ['read-only'];
  const auto = claude ? ['auto', 'default', 'ask', 'plan'] : ['workspace-write', 'auto', 'read-only'];
  const compatible = level === 'turbo' ? full : level === 'strict' ? strict : auto;
  const keep = compatible.includes(current) || (level === 'auto' && current === (claude ? 'acceptEdits' : 'agent'));
  if (keep && !offered.includes(current)) throw new Error(`The adapter no longer offers the saved mode ${current}.`);
  if (keep && !(leavingStrict && level === 'auto' && current !== 'plan')) return current;
  const mode = compatible.find(m => offered.includes(m));
  if (!mode) throw new Error(`The ${claude ? 'Claude' : 'Codex'} adapter offers no compatible ${level === 'turbo' ? 'Full access' : level} mode.`);
  return mode;
}
