// The profile page's accounts: both engines asked at once, each on its own, so one provider that
// fails or hangs never hides the other.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { realpath, stat } from 'node:fs/promises';
import type { AcpAgentConfig } from '../shared/acp.ts';
import path from 'node:path';
import type { AccountsView, ProviderAccount } from '../shared/account.ts';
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

export async function gatherAccounts(engines: Record<Provider, Pick<Engine, 'account'>>, timeoutMs = ACCOUNTS_TIMEOUT_MS, profiles?: AccountProfiles): Promise<AccountsView> {
  const [claude, codex, named] = await Promise.all([
    one('claude', engines.claude, timeoutMs), one('codex', engines.codex, timeoutMs),
    profiles ? namedAccounts(profiles, timeoutMs) : [],
  ]);
  return { claude, codex, ...(named.length && { profiles: named }) };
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

async function namedAccounts(source: AccountProfiles, timeout: number): Promise<ProviderAccount[]> {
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
      const account = await one(provider, { account: read }, timeout);
      const note = !account.signedIn && !account.unavailable ? 'Sign in using this profile’s CLI directory, then refresh.' : account.note;
      // Keep the profile key across adapter renames, reordering or removal of one
      // alias, without sending its filesystem path to the renderer.
      const profileId = homeProfileId(provider, resolved);
      return { ...account, note, profile: names.join(' · '), profileId };
    });
  }
  const result: ProviderAccount[] = [];
  for (let i = 0; i < jobs.length; i += 2) {
    result.push(...await Promise.all(jobs.slice(i, i + 2).map(read => read())));
  }
  return result;
}
