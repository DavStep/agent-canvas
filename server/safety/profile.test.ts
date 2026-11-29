import { describe, expect, it } from 'vitest';
import { isSecretPath, sbplString, SECRET_HOME_DIRS, strictProfile } from './profile.ts';

const input = { cwd: '/Users/owner/code/app', home: '/Users/owner', tmp: '/private/var/folders/x/T/agent-canvas-strict/abc' };

describe('Strict’s sandbox profile', () => {
  const profile = strictProfile(input);

  it('denies everything it does not allow', () => {
    expect(profile.startsWith('(version 1)\n(deny default)\n')).toBe(true);
  });

  it('allows writes only in the session folder and its own temp folder', () => {
    const writes = profile.split('\n').filter((l) => l.startsWith('(allow file-write*') && l.includes('subpath'));
    expect(writes).toEqual([
      '(allow file-write* (subpath "/Users/owner/code/app"))',
      '(allow file-write* (subpath "/private/var/folders/x/T/agent-canvas-strict/abc"))',
    ]);
    // Neither /tmp nor the user's temp folder at large is writable.
    expect(profile).not.toMatch(/allow file-write\* \(subpath "\/private\/tmp"\)/);
  });

  it('allows no network at all: no allow rule for it, and an explicit deny', () => {
    expect(profile).not.toMatch(/\(allow network/);
    expect(profile).toMatch(/\(deny network\*\)/);
    expect(profile).not.toMatch(/mDNSResponder/);
  });

  it('keeps the keychain out of reach: its files are unreadable and its services are not looked up', () => {
    expect(profile).toContain('(deny file-read* (subpath "/Users/owner/Library/Keychains"))');
    expect(profile).toContain('(deny file-read* (subpath "/Library/Keychains"))');
    const services = profile.split('\n').filter((l) => l.startsWith('(allow mach-lookup')).join('\n');
    expect(services).not.toMatch(/SecurityServer|securityd|secd|security\.agent|keychain|trustd|ctkd|authd/i);
    // No blanket lookup either: every service allowed is named.
    expect(profile).not.toMatch(/^\(allow mach-lookup\)$/m);
    expect(profile).not.toMatch(/^\(allow mach\*\)/m);
  });

  it('denies reads of each secret folder under the home folder', () => {
    for (const dir of SECRET_HOME_DIRS) expect(profile).toContain(`(deny file-read* (subpath "/Users/owner/${dir}"))`);
    expect(profile).toContain('(deny file-read* (literal "/Users/owner/.netrc"))');
  });

  it('re-allows the session folder after the secret rules, so its own .env stays readable', () => {
    const deny = profile.lastIndexOf('(deny file-read*');
    const own = profile.indexOf('(allow file-read* (subpath "/Users/owner/code/app"))');
    expect(own).toBeGreaterThan(deny);
  });

  it('keeps guarded paths read-only inside writable folders', () => {
    const p = strictProfile({ ...input, guarded: ['/Users/owner/code/app/.git/hooks', '/Users/owner/code/app/.git/config'] });
    expect(p).toContain('(deny file-write* (subpath "/Users/owner/code/app/.git/hooks"))');
    expect(p.indexOf('(deny file-write* (subpath "/Users/owner/code/app/.git/hooks"))')).toBeGreaterThan(p.indexOf('(allow file-write* (subpath "/Users/owner/code/app"))'));
  });

  it('quotes paths, and refuses ones it cannot express safely', () => {
    expect(sbplString('/a "b"\\c')).toBe('"/a \\"b\\"\\\\c"');
    expect(() => sbplString('/a\nb')).toThrow(/control characters/);
    expect(() => strictProfile({ ...input, cwd: 'relative/path' })).toThrow(/must be absolute/);
    // A folder name cannot break out of its rule.
    const odd = strictProfile({ ...input, cwd: '/Users/owner/code/a")) (allow network*) (allow file-write* (subpath "/' });
    expect(odd).not.toMatch(/^\(allow network/m);
    expect(odd.split('\n').filter((l) => /^\(allow network/.test(l))).toEqual([]);
  });
});

describe('isSecretPath: the same rules for files an agent asks the app to read', () => {
  const where = { cwd: '/Users/owner/code/app', home: '/Users/owner' };

  it('refuses keys, logins, keychains and other projects’ .env files', () => {
    for (const p of [
      '/Users/owner/.ssh/id_ed25519', '/Users/owner/.ssh/config', '/Users/owner/.aws/credentials', '/Users/owner/.netrc', '/Users/owner/.npmrc',
      '/Users/owner/Library/Keychains/login.keychain-db', '/Library/Keychains/System.keychain', '/Users/owner/code/other/.env',
      '/Users/owner/code/other/.env.production', '/Users/owner/code/other/certs/server.pem', '/Users/owner/Documents/id_rsa', '/Users/owner/.config/gh/hosts.yml',
    ]) expect(isSecretPath(p, where), p).toBe(true);
  });

  it('lets ordinary files through, and everything in the session folder', () => {
    for (const p of [
      '/Users/owner/code/other/README.md', '/usr/lib/libc.dylib', '/Users/owner/code/app/.env', '/Users/owner/code/app/certs/dev.pem',
      '/Users/owner/code/other/environment.ts', '/Users/owner/.sshconfig-notes.txt',
    ]) expect(isSecretPath(p, where), p).toBe(false);
  });
});
