import { mkdtemp, readFile, rm, symlink, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ACP_PRESETS } from '../shared/acp.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signOutFixture } from '../e2e/claudeSignOutFixture.ts';
import { RunStore } from '../server/runs/store.ts';
import { validate } from './ipc.ts';
import { accountKey, type ProviderAccount } from '../shared/account.ts';
import { gatherAccounts, interactiveAccounts } from './accounts.ts';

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

describe('interactive account sync', () => {
  it('publishes each login immediately, coalesces overlap and backs off only failed reads', async () => {
    vi.useFakeTimers();
    const a = signedIn('claude'), b = signedIn('codex');
    let finish!: (value: ProviderAccount) => void;
    const slow = new Promise<ProviderAccount>(resolve => { finish = resolve; });
    const claude = vi.fn().mockImplementationOnce(() => slow).mockResolvedValue({ ...a, windows: [], quotaReadFailed: true });
    const codex = vi.fn(async () => b);
    const reader = interactiveAccounts({ claude: { account: claude }, codex: { account: codex } });
    const updates = vi.fn();
    const first = reader.read('due', updates);
    const manual = reader.read('manual', () => {});
    await vi.advanceTimersByTimeAsync(1);
    expect(updates.mock.calls.map(([v]) => v.provider)).toEqual(['codex']);
    expect(codex).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(9999);
    const initial = await first;
    expect((await manual).claude.unavailable).toBe(true);
    const codexTime = initial.codex.checkedAt;
    await vi.advanceTimersByTimeAsync(30_000);
    const retry = await reader.read('due', updates);
    expect(retry.claude).toMatchObject({ signedIn: true, quotaReadFailed: true, windows: [] });
    expect(retry.nextReadAt).toBe(Date.now() + 60_000);
    expect(retry.codex.checkedAt).toBe(codexTime);
    finish(a);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await reader.read('claude', updates)).claude.quotaReadFailed).toBe(true);
    expect(claude).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(70_000);
    await reader.read('due', updates);
    expect(codex).toHaveBeenCalledTimes(2);
    expect(claude).toHaveBeenCalledTimes(3);
    // An explicit refresh bypasses backoff. A valid empty response is not a failed request.
    claude.mockResolvedValue({ ...a, windows: [] });
    const current = await reader.read('manual', updates);
    expect(current.nextReadAt).toBe(Date.now() + 120_000);
    expect(current.claude.quotaReadFailed).toBeUndefined();
  });

  it('bounds repeated native notifications, reuses a warm snapshot, and discards obsolete cache after invalidation', async () => {
    vi.useFakeTimers();
    const claude = vi.fn(async () => signedIn('claude'));
    const codex = vi.fn(async () => signedIn('codex'));
    const reader = interactiveAccounts({ claude: { account: claude }, codex: { account: codex } });
    const sink = () => {};
    await reader.read('due', sink);
    await vi.advanceTimersByTimeAsync(1_000);
    for (let i = 0; i < 10; i++) await reader.read('claude', sink);
    expect(claude).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29_000);
    await reader.read('due', sink);
    expect(claude).toHaveBeenCalledTimes(2);
    expect(codex).toHaveBeenCalledTimes(1);
    reader.clear();
    await reader.read('due', sink);
    expect(codex).toHaveBeenCalledTimes(2);
  });
});

it('pins a queued owner start to the selected adapter and refuses a replacement login after reload', async () => {
  const f = await signOutFixture();
  try {
    const accounts = await f.accounts({ mode: 'manual', id: 'picker' });
    const team = accounts.profiles![0]!;
    expect(accounts.adapterRoutes?.studio).toEqual({ provider: 'claude', profileId: team.profileId });
    const req = validate.newSession({ provider: 'acp', agent: 'studio', loginBinding: team.loginBinding, cwd: f.home,
      model: null, mode: null, text: 'Synthetic draft', images: [] });
    expect(req.loginBinding).toMatch(/^[a-f0-9]{64}$/);
    await expect(f.checkStart(req)).resolves.toBe(req.loginBinding);
    const file = path.join(f.home, 'runs.json');
    const store = await RunStore.load(file);
    const queued = store.queue({ target: { kind: 'new', ...req, title: null }, after: ['upstream'], prompt: req.text, by: 'owner' });
    await store.flush();
    const target = (await RunStore.load(file)).run(queued.id)!.target;
    if (target.kind !== 'new') throw Error('missing fixture target');
    expect(target.loginBinding).toBe(req.loginBinding);
    await f.signOut('native', accountKey(accounts.claude));
    await expect(f.checkStart(target)).resolves.toBe(req.loginBinding);
    await expect(f.checkStart({ provider: 'claude' })).rejects.toThrow('signed out');
    const login = path.join(f.team, 'login.json');
    const status = JSON.parse(await readFile(login, 'utf8'));
    await writeFile(login, JSON.stringify({ ...status, orgId: 'another-studio' }));
    await expect(f.checkStart(target)).rejects.toThrow('selected login changed');
    expect(await f.history(f.team)).toBe('Synthetic conversation');
  } finally { await f.close(); }
});
