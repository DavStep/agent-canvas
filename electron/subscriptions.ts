// Adding and removing subscription logins from Settings → Account. The app never sees a password
// or token: sign-in runs the provider's own command in Terminal, sign-out asks the provider to do it.
// Named profiles the app adds live in their own folder under app data, with a plain adapter
// (claude-agent-acp or codex-acp) pointing at it, which is how the rest of the app finds profiles.
import { chmod, mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { accountKey, signedOut, type ProviderAccount } from '../shared/account.ts';
import { adapterLogin, type AcpAgentConfig } from '../shared/acp.ts';
import type { Provider } from '../shared/chat.ts';
import { homeProfileId } from './accounts.ts';

const HOME_VAR: Record<Provider, string> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' };
const ADAPTER: Record<Provider, string> = { claude: 'claude-agent-acp', codex: 'codex-acp' };
const NAME: Record<Provider, string> = { claude: 'Claude', codex: 'Codex' };

/** A profile name as the owner typed it: one line, short, printable. */
export function profileName(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new TypeError('Name the profile.');
  const name = value.trim().replace(/ +/g, ' ');
  if (!name || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new TypeError('Use a profile name of 1 to 40 characters.');
  return name;
}

/** A folder and adapter id for a name, unique among the configured adapters. */
export function profileSlot(provider: Provider, name: string, agents: readonly Pick<AcpAgentConfig, 'id'>[], root: string) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'profile';
  const taken = new Set(agents.map(a => a.id));
  let id = `${provider}-${base}`;
  for (let n = 2; taken.has(id); n++) id = `${provider}-${base}-${n}`;
  return { id, directory: path.join(root, id) };
}

/** Single-quoted for zsh. */
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The sign-in line for Terminal: what the owner would type themselves. */
export function signInCommand(provider: Provider, executable: string, directory?: string): string {
  const login = provider === 'claude' ? `${quote(executable)} auth login` : `${quote(executable)} login`;
  return directory ? `${HOME_VAR[provider]}=${quote(directory)} ${login}` : login;
}

export interface ConnectDeps {
  agents(): readonly AcpAgentConfig[];
  saveAgents(agents: AcpAgentConfig[]): Promise<void>;
  /** Where the app keeps the folders of profiles it adds. */
  profilesRoot: string;
  nativeCodexHome?: string;
  readProfile?(provider: Provider, directory: string): Promise<ProviderAccount>;
  executable(provider: Provider): Promise<string | null>;
  /** Opens a file with its default app (Terminal for .command). */
  open(file: string): Promise<string>;
  /** Folder for the one-off script Terminal runs. */
  scratch: string;
  demo: boolean;
}

/** Sets up a new profile (when named), then opens Terminal at the provider's sign-in. */
export async function connectSubscription(deps: ConnectDeps, provider: Provider, name?: string, existing?: string) {
  const program = deps.demo ? (provider === 'claude' ? 'claude' : 'codex') : await deps.executable(provider);
  if (!program) throw new Error(`${NAME[provider]} is not installed on this Mac.`);
  let directory: string | undefined;
  let profileId: string | undefined;
  if (existing !== undefined) {
    if (name) throw new Error('Choose an existing profile or name a new one.');
    const login = await profileHome(provider, existing, deps.agents());
    if (login.native) throw new Error('Choose a named profile.');
    if (!deps.readProfile || !signedOut(await deps.readProfile(provider, login.directory))) {
      throw new Error('This profile is no longer confirmed signed out. Refresh Account and choose the login again.');
    }
    directory = login.directory;
    profileId = existing;
  }
  if (name) {
    const occupied: { id: string }[] = [...deps.agents()];
    let slot = profileSlot(provider, name, occupied, deps.profilesRoot);
    if (!deps.demo) {
      await mkdir(deps.profilesRoot, { recursive: true, mode: 0o700 });
      // Removed adapters can still have credentials or history at their old location.
      for (;;) {
        try { await mkdir(slot.directory, { mode: 0o700 }); break; }
        catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
        occupied.push(slot);
        slot = profileSlot(provider, name, occupied, deps.profilesRoot);
      }
    }
    directory = slot.directory;
    profileId = homeProfileId(provider, deps.demo ? directory : await realpath(directory));
    const agent: AcpAgentConfig = { id: slot.id, name, command: ADAPTER[provider], args: [], env: { [HOME_VAR[provider]]: directory }, icon: provider };
    await deps.saveAgents([...deps.agents(), agent]);
  }
  const command = signInCommand(provider, program, directory ?? (provider === 'codex' ? deps.nativeCodexHome : undefined));
  if (deps.demo) return { command, profileId, opened: false };
  await mkdir(deps.scratch, { recursive: true, mode: 0o700 });
  const file = path.join(deps.scratch, `sign-in-${provider}-${Date.now().toString(36)}.command`);
  // The script removes itself. Terminal keeps the window, so the provider's messages stay readable.
  await writeFile(file, [
    '#!/bin/zsh -l',
    `rm -f -- ${quote(file)}`,
    `echo ${quote(`Signing in to ${NAME[provider]}${name ? ` for the profile “${name}”` : ''}…`)}`,
    command,
    `echo; echo ${quote('When the sign-in finishes, return to Agent canvas. Account refreshes by itself.')}`,
    '',
  ].join('\n'), { mode: 0o700 });
  await chmod(file, 0o700);
  const failed = await deps.open(file);
  return { command, profileId, opened: !failed };
}

/** The folder of a configured profile (its adapter's home), or the native login. */
export async function profileHome(provider: Provider, profile: string, agents: readonly AcpAgentConfig[]) {
  if (profile === 'native') return { native: true as const, directory: undefined };
  if (!/^home:[a-f0-9]{64}$/.test(profile)) throw new Error(`Invalid ${NAME[provider]} profile.`);
  for (const agent of agents) {
    const login = adapterLogin(agent);
    if (login?.provider !== provider || !login.directory) continue;
    const resolved = await realpath(login.directory).catch(() => null);
    if (resolved && homeProfileId(provider, resolved) === profile) return { native: false as const, directory: login.directory };
  }
  throw new Error('This login or its configuration changed. Refresh Account and try again.');
}

export interface CodexSignOutDeps {
  agents(): readonly AcpAgentConfig[];
  /** The native engine: its own account read and logout. */
  native: { account(): Promise<ProviderAccount>; logout(): Promise<void> };
  /** A short-lived reader for a profile's home. */
  profile(directory: string): { account(): Promise<ProviderAccount>; logout(): Promise<void>; stop(): Promise<void> };
}

/** Sign out of one Codex login, only if it is still the login the owner picked. */
export function codexSignOut(deps: CodexSignOutDeps) {
  let pending = false;
  return async (profile: unknown, identity: unknown) => {
    if (typeof profile !== 'string' || typeof identity !== 'string' || !identity || identity.length > 4096) throw new Error('Invalid Codex profile.');
    if (pending) throw new Error('A Codex sign-out is already in progress.');
    pending = true;
    try {
      const home = await profileHome('codex', profile, deps.agents());
      const reader = home.native ? null : deps.profile(home.directory);
      const engine = reader ?? deps.native;
      try {
        const account = await engine.account();
        const key = accountKey({ ...account, provider: 'codex', ...(home.native ? {} : { profileId: profile }) });
        if (!account.signedIn || key !== identity) throw new Error('This Codex login changed. Refresh Account and select it again.');
        await engine.logout();
        const after = await engine.account();
        if (after.signedIn) throw new Error('Codex ran sign-out, but still reports this login. Refresh Account to check it.');
      } finally {
        await reader?.stop();
      }
    } finally {
      pending = false;
    }
  };
}

/** After a named profile is signed out: drop the adapters the app itself made for it. */
export async function forgetAppProfile(provider: Provider, profile: string, agents: readonly AcpAgentConfig[], profilesRoot: string) {
  if (profile === 'native') return null;
  const root = await realpath(profilesRoot).catch(() => profilesRoot);
  const keep: AcpAgentConfig[] = [];
  let dropped = false;
  for (const agent of agents) {
    const login = adapterLogin(agent);
    const resolved = login?.provider === provider && login.directory ? await realpath(login.directory).catch(() => null) : null;
    if (resolved && resolved.startsWith(root + path.sep) && homeProfileId(provider, resolved) === profile) { dropped = true; continue; }
    keep.push(agent);
  }
  return dropped ? keep : null;
}
