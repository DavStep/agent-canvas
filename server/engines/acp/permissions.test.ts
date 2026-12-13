import { expect, it } from 'vitest';
import { permissionMode } from './permissions.ts';

it('keeps compatible legacy selections without upgrading them on load', () => {
  const claude = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'];
  for (const mode of claude.slice(0, -1)) expect(permissionMode('claude', 'auto', claude, mode)).toBe(mode);
  expect(permissionMode('claude', 'strict', claude, 'acceptEdits')).toBe('default');
  expect(permissionMode('claude', 'auto', claude, 'plan', true)).toBe('plan');
  expect(permissionMode('codex', 'auto', ['read-only', 'workspace-write'], 'read-only')).toBe('read-only');
  expect(() => permissionMode('claude', 'auto', ['auto'], 'plan')).toThrow(/no longer offers/);
});

it('uses a compatible asking mode if Auto is unavailable and refuses missing safeguards or Full access', () => {
  expect(permissionMode('claude', 'auto', ['default', 'bypassPermissions'], 'bypassPermissions')).toBe('default');
  expect(() => permissionMode('claude', 'turbo', ['default', 'auto'], 'auto')).toThrow(/Full access/);
  expect(() => permissionMode('codex', 'strict', ['workspace-write'], 'workspace-write')).toThrow(/strict/);
  expect(() => permissionMode('codex', 'auto', ['agent-full-access'], 'agent-full-access')).toThrow(/auto/);
});
