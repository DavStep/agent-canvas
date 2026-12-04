import { mkdtemp, rm, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ACP_PRESETS } from '../shared/acp.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderAccount } from '../shared/account.ts';
import { gatherAccounts } from './accounts.ts';

const signedIn = (provider: 'claude' | 'codex'): ProviderAccount =>
  ({ provider, signedIn: true, email: `${provider}@example.com`, plan: 'pro', windows: [{ label: '5 h', usedPercent: 10, resetsAt: null }], note: null });

afterEach(() => { vi.useRealTimers(); });

describe('gatherAccounts', () => {
  it("asks both engines at once and returns each provider's account", async () => {
    const claude = vi.fn(async () => signedIn('claude'));
    const codex = vi.fn(async () => signedIn('codex'));
    await expect(gatherAccounts({ claude: { account: claude }, codex: { account: codex } })).resolves.toEqual({
      claude: signedIn('claude'), codex: signedIn('codex'),
    });
    expect(claude).toHaveBeenCalledTimes(1);
    expect(codex).toHaveBeenCalledTimes(1);
  });

  it('one engine throwing gives that panel a signed-out note; the other still shows', async () => {
    const view = await gatherAccounts({
      claude: { account: async () => { throw new Error('spawn claude ENOENT'); } },
      codex: { account: async () => signedIn('codex') },
    });
    expect(view.claude).toEqual({ provider: 'claude', signedIn: false, unavailable: true, email: null, plan: null, windows: [], note: 'Could not read this account. Refresh to try again.' });
    expect(view.codex).toEqual(signedIn('codex'));
  });

  it('an engine that does not answer within the time limit is cut off; the call never rejects', async () => {
    vi.useFakeTimers();
    const pending = gatherAccounts({
      claude: { account: async () => signedIn('claude') },
      codex: { account: () => new Promise<ProviderAccount>(() => {}) },
    }, 10_000);
    await vi.advanceTimersByTimeAsync(9_999);
    let settled = false;
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const view = await pending;
    expect(view.claude).toEqual(signedIn('claude'));
    expect(view.codex).toEqual({ provider: 'codex', signedIn: false, unavailable: true, email: null, plan: null, windows: [], note: 'Codex did not answer within 10 s' });
  });

  it('a malformed answer is replaced too, so the page always gets the right provider', async () => {
    const view = await gatherAccounts({
      claude: { account: async () => signedIn('codex') },
      codex: { account: async () => null as unknown as ProviderAccount },
    });
    expect(view.claude).toMatchObject({ provider: 'claude', signedIn: true });
    expect(view.codex).toMatchObject({ provider: 'codex', signedIn: false, note: 'Could not read the account: no answer' });
  });
});

it('reads separately configured native adapter homes, collapses aliases, and never runs a custom command or forwards environment credentials', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'subscription-test-'));
  try {
    const claude = { ...ACP_PRESETS[1]!, id: 'work', name: 'Work login', env: { CLAUDE_CONFIG_DIR: dir } };
    const agents = [ACP_PRESETS[1]!, claude, { ...claude, id: 'alias', name: 'Also work' },
      { ...claude, id: 'other', command: 'other-agent' }, { ...claude, id: 'external', env: { AUTH_OVERRIDE: 'invented-value' } }];
    const read = vi.fn(async () => ({ ...signedIn('claude'), plan: 'free', email: 'sam2@example.com', windows: [] }));
    const engines = { claude: { account: async () => ({ ...signedIn('claude'), email: 'sam@example.com' }) }, codex: { account: async () => signedIn('codex') } };
    const result = await gatherAccounts(engines, 2000, { agents: () => agents, read });
    expect(read.mock.calls).toEqual([['claude', dir]]);
    expect(result.claude).toMatchObject({ plan: 'pro', email: 'sam@example.com' });
    expect(result.profiles).toMatchObject([{ profile: 'Work login · Also work', email: 'sam2@example.com', plan: 'free', windows: [] },
      { profileId: 'external', unavailable: true, email: null, plan: null, windows: [] }]);
    expect(JSON.stringify(result)).not.toContain('invented-value');
    expect(JSON.stringify(result)).not.toContain(dir);
    agents.splice(1);
    expect((await gatherAccounts(engines, 2000, { agents: () => agents, read })).profiles).toBeUndefined();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('uses a stable profile identity for aliases of one home and skips aliases of the native login', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'rail-test-'));
  try {
    const native = path.join(root, 'native'), work = path.join(root, 'work'), link = path.join(root, 'alias');
    await mkdir(native);
    await mkdir(work);
    await symlink(work, link);
    const agent = (id: string, dir: string) => ({ ...ACP_PRESETS[1]!, id, name: id, env: { CLAUDE_CONFIG_DIR: dir } });
    const agents = [agent('main', native), agent('team', work), agent('alias', link)];
    const engines = { claude: { account: async () => signedIn('claude') }, codex: { account: async () => signedIn('codex') } };
    const source = { agents: () => agents, nativeHomes: { claude: native, codex: native }, read: vi.fn(async () => signedIn('claude')) };
    const first = await gatherAccounts(engines, 2000, source);
    expect(first.profiles).toHaveLength(1);
    expect(first.profiles![0]!.profile).toBe('team · alias');
    agents.reverse();
    const next = await gatherAccounts(engines, 2000, source);
    expect(next.profiles![0]!.profileId).toBe(first.profiles![0]!.profileId);
    expect(source.read).toHaveBeenCalledTimes(2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
