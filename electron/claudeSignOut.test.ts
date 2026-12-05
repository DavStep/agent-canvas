import { symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { signOutFixture } from '../e2e/claudeSignOutFixture.ts';
import { accountKey } from '../shared/account.ts';
import { claudeSignOut } from './claudeSignOut.ts';

let f: Awaited<ReturnType<typeof signOutFixture>>;
beforeEach(async () => { f = await signOutFixture(); });
afterEach(async () => { await f.close(); });

it('never falls back to native for a removed, invalid or changed target', async () => {
  const team = (await f.accounts()).profiles![0]!;
  await expect(f.signOut(undefined, accountKey(team))).rejects.toThrow('Invalid Claude profile');
  await expect(f.signOut('native', accountKey(team))).rejects.toThrow('changed');
  const agent = f.scope.agents()[0]!;
  agent.env.CLAUDE_CONFIG_DIR = path.join(f.home, 'absent');
  await expect(f.signOut(team.profileId, accountKey(team))).rejects.toThrow('changed');
  expect((await f.accounts()).claude.plan).toBe('max');
});

it('rejects shared credential files before reserving any session', async () => {
  const a = (await f.accounts()).profiles![0]!;
  await symlink(path.join(f.native, 'unused-fixture'), path.join(f.team, '.credentials.json'));
  const reserve = vi.fn(f.scope.reserve);
  await expect(claudeSignOut({ ...f.scope, reserve })(a.profileId, accountKey(a))).rejects.toThrow('shared credential');
  expect(reserve).not.toHaveBeenCalled();
});

it('rechecks identity under the reservation and releases it on failure', async () => {
  const a = (await f.accounts()).profiles![0]!;
  const release = vi.fn();
  const action = claudeSignOut({ ...f.scope, reserve: async () => {
    await writeFile(path.join(f.team, 'login.json'), JSON.stringify({ configDirectory: f.team, loggedIn: true,
      authMethod: 'claude.ai', email: 'changed@example.com', orgId: 'new', subscriptionType: 'free' }));
    return release;
  } });
  await expect(action(a.profileId, accountKey(a))).rejects.toThrow('changed');
  expect(release).toHaveBeenCalledOnce();
  expect((await f.accounts()).profiles![0]!.plan).toBe('free');
});

it('reserves every alias of the selected home and leaves the other login queryable', async () => {
  const agent = f.scope.agents()[0]!;
  f.scope.agents().push({ ...agent, id: 'alias', name: 'Alias' });
  const view = await f.accounts(), a = view.profiles![0]!;
  expect(view.profiles).toHaveLength(1);
  expect(a.profile).toContain('Alias');
  const reserve = vi.fn(f.scope.reserve);
  await claudeSignOut({ ...f.scope, reserve })(a.profileId, accountKey(a));
  const [native, matches] = reserve.mock.calls[0]!;
  expect(native).toBe(false);
  expect(f.scope.agents().every(matches)).toBe(true);
  expect(matches({ ...agent, env: {} })).toBe(false);
  expect((await f.accounts()).claude.signedIn).toBe(true);
  expect((await f.accounts()).profiles![0]!.signedIn).toBe(false);
});
