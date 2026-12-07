// The profile page's accounts: both engines asked at once, each on its own, so one provider that
// fails or hangs never hides the other.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { realpath, stat } from 'node:fs/promises';
import type { AcpAgentConfig } from '../shared/acp.ts';
import path from 'node:path';
import type { AccountReadMode, AccountsView, ProviderAccount } from '../shared/account.ts';
import type { Provider } from '../shared/chat.ts';
import type { Engine } from '../server/engines/engine.ts';

export const ACCOUNTS_TIMEOUT_MS = 10_000;
const NAME: Record<Provider, string> = { claude: 'Claude', codex: 'Codex' };

const unavailable = (provider: Provider, note: string): ProviderAccount =>
  ({ provider, signedIn: false, unavailable: true, email: null, plan: null, windows: [], note });

/** One provider's account, or a signed-out panel saying why there is none. Never rejects. */
async function one(provider: Provider, engine: Pick<Engine, 'account'>, timeoutMs: number): Promise<ProviderAccount> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), timeoutMs);
    timer.unref?.();
  });
  try {
    const answer = await Promise.race([engine.account(), late]);
    if (answer === 'late') return unavailable(provider, `${NAME[provider]} did not answer within ${Math.round(timeoutMs / 1000)} s`);
    if (typeof answer !== 'object' || answer === null) return unavailable(provider, 'Could not read the account: no answer');
    return { ...answer, provider };
  } catch {
    return unavailable(provider, 'Could not read this account. Refresh to try again.');
  } finally {
    clearTimeout(timer);
  }
}

type Engines = Record<Provider, Pick<Engine, 'account'>>;
type Probe = (provider: Provider, profileId: string | undefined, read: () => Promise<ProviderAccount>, profile?: string) => Promise<ProviderAccount>;
const direct: Probe = async (_provider, profileId, read, profile) =>
  ({ ...await read(), ...(profileId && { profileId, profile }) });

export async function gatherAccounts(engines: Engines, timeoutMs = ACCOUNTS_TIMEOUT_MS, profiles?: AccountProfiles, probe: Probe = direct): Promise<AccountsView> {
  const [claude, codex, named] = await Promise.all([
    probe('claude', undefined, () => one('claude', engines.claude, timeoutMs)),
    probe('codex', undefined, () => one('codex', engines.codex, timeoutMs)),
    profiles ? namedAccounts(profiles, timeoutMs, probe) : [],
  ]);
  return { claude, codex, ...(named.length && { profiles: named }) };
}

/** Cache only interactive reads, by canonical CLI home. The report publisher still asks for a fresh snapshot. */
export function interactiveAccounts(engines: Engines, profiles?: AccountProfiles, timeoutMs = ACCOUNTS_TIMEOUT_MS, clock = Date.now) {
  type Entry = { value?: ProviderAccount; pending?: Promise<ProviderAccount>; failures: number; due: number };
  let cache = new Map<string, Entry>();
  let generation = 0;
  return {
    clear() { cache = new Map(); generation++; },
    async read(mode: AccountReadMode, publish: (account: ProviderAccount) => void) {
      const entries = cache;
      const seen = new Set<string>();
      const version = ++generation;
      const probe: Probe = async (provider, profileId, read, profile) => {
        const key = provider + ':' + (profileId ?? '');
        seen.add(key);
        const entry = entries.get(key) ?? { failures: 0, due: 0 };
        entries.set(key, entry);
        const now = clock();
        // Native CLI notifications concern that native login only. Coalesce bursts and
        // respect failure backoff even if the provider keeps sending limit events.
        if (mode === provider && !profileId && !entry.failures && entry.value?.checkedAt !== undefined) {
          entry.due = Math.min(entry.due, entry.value.checkedAt + 30_000);
        }
        if (!entry.pending && (mode === 'manual' || !entry.value || now >= entry.due)) {
          entry.pending = read().then(value => {
            const checkedAt = clock();
            entry.value = { ...value, checkedAt };
            entry.failures = value.unavailable || value.quotaReadFailed ? Math.min(5, entry.failures + 1) : 0;
            entry.due = checkedAt + (entry.failures ? 30_000 * 2 ** (entry.failures - 1) : 120_000);
            return entry.value;
          }).finally(() => { entry.pending = undefined; });
        }
        const value = await (entry.pending ?? entry.value!);
        const account = profileId ? { ...value, profileId, profile } : value;
        publish(account);
        return account;
      };
      const view = await gatherAccounts(engines, timeoutMs, profiles, probe);
      if (version === generation) for (const key of entries.keys()) if (!seen.has(key)) entries.delete(key);
      const deadlines = [...seen].map(key => entries.get(key)?.due ?? clock());
      return { ...view, nextReadAt: Math.min(...deadlines) };
    },
  };
}

/** Settings is the source of configured adapter logins. Never run adapter commands or
 * pass their environment to an account probe. Only an explicit provider home selects it. */
export interface AccountProfiles {
  agents(): readonly AcpAgentConfig[];
  /** Homes used by the native CLI login, before applying a named adapter override. */
  nativeHomes?: Record<Provider, string>;
  read(provider: Provider, directory: string): Promise<ProviderAccount>;
}

export const homeProfileId = (provider: Provider, resolved: string) =>
  'home:' + createHash('sha256').update(provider + ':' + resolved).digest('hex');

async function namedAccounts(source: AccountProfiles, timeout: number, probe: Probe): Promise<ProviderAccount[]> {
  const jobs: Array<() => Promise<ProviderAccount>> = [];
  const homes = new Map<string, string[]>();
  const native = source.nativeHomes ?? { claude: path.join(homedir(), '.claude'), codex: path.join(homedir(), '.codex') };
  const canonical = (directory: string) => realpath(directory).catch(() => path.resolve(directory));
  const nativePaths = { claude: await canonical(native.claude), codex: await canonical(native.codex) };
  for (const agent of source.agents()) {
    const command = path.basename(agent.command);
    const provider = command === 'claude-agent-acp' ? 'claude' : command === 'codex-acp' ? 'codex' : null;
    if (!provider) continue;
    const key = provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME';
    const directory = agent.env[key];
    if (agent.args.length || Object.keys(agent.env).some(k => k !== key) || (directory && !path.isAbsolute(directory))) {
      jobs.push(async () => ({ ...unavailable(provider, 'Canvas cannot verify this adapter’s login configuration. Check its environment in Settings → Agents.'),
        profile: agent.name, profileId: agent.id }));
      continue;
    }
    if (!directory) continue; // The preset uses the same login as the native provider.
    const resolved = await canonical(directory);
    if (resolved === nativePaths[provider]) continue;
    const address = provider + ':' + resolved;
    const alias = homes.get(address);
    if (alias) { alias.push(agent.name); continue; }
    const names = [agent.name];
    homes.set(address, names);
    jobs.push(async () => {
      const read = async () => (await stat(directory)).isDirectory() ? source.read(provider, directory)
        : unavailable(provider, 'The configured profile directory is unavailable.');
      return probe(provider, homeProfileId(provider, resolved), async () => {
        const account = await one(provider, { account: read }, timeout);
        const note = !account.signedIn && !account.unavailable ? 'Sign in using this profile’s CLI directory, then refresh.' : account.note;
        return { ...account, note };
      }, names.join(' · '));
    });
  }
  const result: ProviderAccount[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      result[i] = await jobs[i]!();
    }
  };
  await Promise.all([worker(), worker()]);
  return result;
}
