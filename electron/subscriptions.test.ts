import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { accountKey, type ProviderAccount } from '../shared/account.ts';
import type { AcpAgentConfig } from '../shared/acp.ts';
import { homeProfileId } from './accounts.ts';
import { codexSignOut, connectSubscription, forgetAppProfile, profileName, profileSlot, signInCommand } from './subscriptions.ts';

let dir: string;
beforeEach(async () => { dir = await realpath(await mkdtemp(path.join(tmpdir(), 'ac-subs-'))); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const codexAccount = (email: string, signedIn = true): ProviderAccount =>
  ({ provider: 'codex', signedIn, subscription: signedIn, email: signedIn ? email : null, plan: signedIn ? 'pro' : null, windows: [], note: null });

it('takes one short printable line as a profile name', () => {
  expect(profileName('  Work   laptop ')).toBe('Work laptop');
  expect(profileName(undefined)).toBeUndefined();
  expect(() => profileName('x'.repeat(41))).toThrow();
  expect(() => profileName('bad\nname')).toThrow();
  expect(() => profileName(7)).toThrow();
});

it('gives each profile its own folder and adapter id', () => {
  const agents = [{ id: 'claude-work' }] as AcpAgentConfig[];
  expect(profileSlot('claude', 'Work', agents, '/p')).toEqual({ id: 'claude-work-2', directory: '/p/claude-work-2' });
  expect(profileSlot('codex', '✨', [], '/p').id).toBe('codex-profile');
});

it('quotes the sign-in command so a path cannot become a second command', () => {
  expect(signInCommand('claude', '/Apps/c laude', "/h/it's")).toBe(`CLAUDE_CONFIG_DIR='/h/it'\\''s' '/Apps/c laude' auth login`);
  expect(signInCommand('codex', '/bin/codex')).toBe(`'/bin/codex' login`);
});

it('sets up a named profile with its adapter and opens a self-removing script in Terminal', async () => {
  let agents: AcpAgentConfig[] = [];
  const open = vi.fn(async () => '');
  const result = await connectSubscription({
    agents: () => agents, saveAgents: async a => { agents = a; }, profilesRoot: path.join(dir, 'profiles'), scratch: path.join(dir, 'tmp'),
    executable: async () => '/bin/codex', open, demo: false,
  }, 'codex', 'Work');
  const home = path.join(dir, 'profiles', 'codex-work');
  expect(agents).toEqual([{ id: 'codex-work', name: 'Work', command: 'codex-acp', args: [], env: { CODEX_HOME: home }, icon: 'codex' }]);
  expect(result).toEqual({ profileId: homeProfileId('codex', home), command: `CODEX_HOME='${home}' '/bin/codex' login`, opened: true });
  const script = await readFile((open.mock.calls[0] as unknown as [string])[0], 'utf8');
  expect(script).toContain(result.command);
  expect(script.split('\n')[1]).toMatch(/^rm -f -- '/);
});

it('refuses to sign out a Codex login that changed since it was picked, and signs out the one picked', async () => {
  const home = path.join(dir, 'work');
  await mkdir(home);
  const profile = homeProfileId('codex', home);
  const agents: AcpAgentConfig[] = [{ id: 'codex-work', name: 'Work', command: 'codex-acp', args: [], env: { CODEX_HOME: home }, icon: 'codex' }];
  let current = codexAccount('a@example.com');
  const reader = { account: vi.fn(async () => current), logout: vi.fn(async () => { current = codexAccount('', false); }), stop: vi.fn(async () => {}) };
  const signOut = codexSignOut({ agents: () => agents, native: { account: async () => codexAccount('n@example.com'), logout: vi.fn() }, profile: () => reader });
  await expect(signOut(profile, accountKey({ ...codexAccount('b@example.com'), profileId: profile }))).rejects.toThrow('changed');
  expect(reader.logout).not.toHaveBeenCalled();
  await signOut(profile, accountKey({ ...codexAccount('a@example.com'), profileId: profile }));
  expect(reader.logout).toHaveBeenCalledOnce();
  expect(reader.stop).toHaveBeenCalledTimes(2);
  await expect(signOut('home:' + '0'.repeat(64), 'x')).rejects.toThrow('changed');
});

it('forgets only the adapters the app made for a signed-out profile', async () => {
  const root = path.join(dir, 'profiles');
  const mine = path.join(root, 'claude-work'), theirs = path.join(dir, 'own');
  await mkdir(mine, { recursive: true }); await mkdir(theirs);
  const agents: AcpAgentConfig[] = [
    { id: 'claude-work', name: 'Work', command: 'claude-agent-acp', args: [], env: { CLAUDE_CONFIG_DIR: mine }, icon: 'claude' },
    { id: 'own', name: 'Own', command: 'claude-agent-acp', args: [], env: { CLAUDE_CONFIG_DIR: theirs }, icon: 'claude' },
  ];
  expect((await forgetAppProfile('claude', homeProfileId('claude', mine), agents, root))?.map(a => a.id)).toEqual(['own']);
  expect(await forgetAppProfile('claude', homeProfileId('claude', theirs), agents, root)).toBeNull();
  expect(await forgetAppProfile('claude', 'native', agents, root)).toBeNull();
});

it('reconnects by persistent home id and never recycles an old profile directory', async () => {
  const profilesRoot = path.join(dir, 'profiles');
  const old = path.join(profilesRoot, 'codex-work');
  await mkdir(old, { recursive: true });
  let agents: AcpAgentConfig[] = [];
  let stillSignedOut = true;
  const deps = { readProfile: async () => codexAccount('example@example.com', !stillSignedOut), agents: () => agents, saveAgents: async (next: AcpAgentConfig[]) => { agents = next; },
    profilesRoot, scratch: path.join(dir, 'tmp'), executable: async () => '/bin/codex', open: async () => '', demo: false };
  const created = await connectSubscription(deps, 'codex', 'Work');
  expect(agents[0]?.id).toBe('codex-work-2');
  expect(created.profileId).toBe(homeProfileId('codex', old + '-2'));
  expect((await connectSubscription(deps, 'codex', undefined, created.profileId)).command).toBe(created.command);
  stillSignedOut = false;
  await expect(connectSubscription(deps, 'codex', undefined, created.profileId)).rejects.toThrow('no longer confirmed signed out');
  expect(agents).toHaveLength(1);
});
