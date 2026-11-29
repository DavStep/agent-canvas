import { describe, expect, it } from 'vitest';
import { claudeStrictDenyRules, claudeStrictSandbox, CODEX_STRICT_PROFILE, CODEX_STRICT_READ_PROFILE, codexStrictProfile, codexStrictStart } from './providers.ts';
import { agentStart } from './tools.ts';

describe('Strict on Claude: Claude Code’s own sandbox', () => {
  const sandbox = claudeStrictSandbox();

  it('is on, and the session stops rather than run without it', () => {
    expect(sandbox.enabled).toBe(true);
    expect(sandbox.failIfUnavailable).toBe(true);
  });

  it('has no way out: no unsandboxed retry, and a sandboxed command still asks', () => {
    expect(sandbox.allowUnsandboxedCommands).toBe(false);
    expect(sandbox.autoAllowBashIfSandboxed).toBe(false);
    expect(sandbox).not.toHaveProperty('excludedCommands');
  });

  it('allows no network: an empty allowlist that refuses instead of asking', () => {
    expect(sandbox.network).toEqual({ allowedDomains: [], strictAllowlist: true, allowLocalBinding: false, allowAllUnixSockets: false });
  });

  it('denies reads of keys, keychains, cloud logins and .env files under the home folder', () => {
    for (const p of ['~/.ssh', '~/.aws', '~/.gnupg', '~/Library/Keychains', '~/.netrc', '~/**/.env', '~/**/.env.*', '/Library/Keychains']) {
      expect(sandbox.filesystem.denyRead).toContain(p);
    }
    // Claude Code must still read its own folder to run at all.
    expect(sandbox.filesystem.denyRead).not.toContain('~/.claude');
  });

  it('keeps Claude’s own Read tool, which the sandbox does not cover, away from the same secrets', () => {
    const rules = claudeStrictDenyRules();
    expect(rules).toContain('Read(~/.ssh/**)');
    expect(rules).toContain('Read(~/**/.env)');
    expect(rules).toContain('Read(//Library/Keychains/**)');
    expect(rules.every((r) => r.startsWith('Read('))).toBe(true);
  });
});

describe('Strict on Codex: its own sandbox, through a permissions profile', () => {
  it('extends Codex’s workspace profile with the network off and secrets denied', () => {
    const profile = codexStrictProfile('/Users/owner', false) as { extends: string; network: unknown; filesystem: Record<string, string> };
    expect(profile.extends).toBe(':workspace');
    expect(profile.network).toEqual({ enabled: false });
    expect(profile.filesystem['/Users/owner/.ssh']).toBe('deny');
    expect(profile.filesystem['/Users/owner/Library/Keychains']).toBe('deny');
    expect(profile.filesystem['/Users/owner/**/.env']).toBe('deny');
    expect(Object.values(profile.filesystem).every((v) => v === 'deny')).toBe(true);
    // Codex's own folder stays readable to its commands.
    expect(profile.filesystem).not.toHaveProperty('/Users/owner/.codex');
  });

  it('Read only extends the read-only profile', () => {
    expect((codexStrictProfile('/Users/owner', true) as { extends: string }).extends).toBe(':read-only');
  });

  it('a thread starts with approval policy untrusted, the profile by name, and both profiles defined on it', () => {
    const start = codexStrictStart('/Users/owner', false);
    expect(start.approvalPolicy).toBe('untrusted');
    expect(start.permissions).toBe(CODEX_STRICT_PROFILE);
    expect(Object.keys(start.config)).toEqual([`permissions.${CODEX_STRICT_PROFILE}`, `permissions.${CODEX_STRICT_READ_PROFILE}`]);
    expect(codexStrictStart('/Users/owner', true).permissions).toBe(CODEX_STRICT_READ_PROFILE);
    // Never beside the old sandbox setting: Codex refuses the two together.
    expect(start).not.toHaveProperty('sandbox');
  });
});

describe('what an agent’s request for a level becomes', () => {
  it('Turbo, as a level or as a mode, becomes Auto and the agent is told why', () => {
    expect(agentStart('claude', 'turbo', null)).toEqual({ safety: 'auto', mode: null, note: expect.stringMatching(/starts in Auto, not Turbo: only the owner can turn Turbo on/) });
    expect(agentStart('claude', undefined, 'bypassPermissions')).toMatchObject({ mode: null, note: expect.stringMatching(/not Turbo/) });
    expect(agentStart('codex', undefined, 'full-access')).toMatchObject({ mode: null, note: expect.stringMatching(/not Turbo/) });
  });

  it('Strict is honoured, and nothing asked leaves the request as it was', () => {
    expect(agentStart('claude', 'strict', null)).toEqual({ safety: 'strict', mode: 'default', note: '' });
    expect(agentStart('claude', undefined, null)).toEqual({ mode: null, note: '' });
    expect(agentStart('claude', undefined, 'plan')).toEqual({ mode: 'plan', note: '' });
  });
});
