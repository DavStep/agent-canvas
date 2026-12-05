// Only trusted renderer IPC reaches this action. The caller selects an existing
// login by opaque key. Command, environment and path always come from main.
import { execFile } from 'node:child_process';
import { lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { accountKey } from '../shared/account.ts';
import type { AcpAgentConfig } from '../shared/acp.ts';
import { readClaudeLogin } from '../server/engines/claude/loginStatus.ts';
import { homeProfileId } from './accounts.ts';

interface Scope {
  agents(): readonly AcpAgentConfig[];
  env: Record<string, string>;
  executable: string;
  reserve(native: boolean, matches: (agent: AcpAgentConfig) => boolean): Promise<() => void>;
}
const changed = 'This Claude login or its configuration changed. Refresh Account and select it again.';

async function resolveTarget(scope: Scope, native: boolean, profile: string, home: string) {
  const nativeHome = path.join(home, '.claude');
  let directory: string | undefined = native ? nativeHome : undefined;
  const adapters: string[] = [];

  const resolvedNative = await realpath(nativeHome).catch(() => null);
  for (const agent of scope.agents()) {
    if (path.basename(agent.command) !== 'claude-agent-acp') continue;
    const configured = agent.env.CLAUDE_CONFIG_DIR;
    if (!configured) { if (native) adapters.push(agent.id); continue; }
    if (!path.isAbsolute(configured)) continue;
    const resolved = await realpath(configured).catch(() => null);
    if (native && resolved && resolved === resolvedNative)
      throw new Error('An adapter explicitly points at the native Claude directory. Give it a separate home before signing out.');
    if (resolved === resolvedNative) continue;
    if (!resolved || homeProfileId('claude', resolved) !== profile) continue;
    if (agent.args.length || Object.keys(agent.env).some(k => k !== 'CLAUDE_CONFIG_DIR') ||
      (directory && directory !== configured)) throw new Error('These adapters share a directory with different login settings. Separate their CLI homes before signing out.');
    directory = configured;
    adapters.push(agent.id);
  }
  if (!directory || !(await stat(directory).catch(() => null))?.isDirectory()) throw new Error(changed);
  return { directory, adapters: adapters.sort() };
}

export function claudeSignOut(scope: Scope) {
  let pending = false;
  return async (profile: unknown, identity: unknown) => {
    if (typeof profile !== 'string' || (profile !== 'native' && !/^home:[a-f0-9]{64}$/.test(profile))
      || typeof identity !== 'string' || !identity || identity.length > 4096) throw new Error('Invalid Claude profile.');
    if (pending) throw new Error('A Claude sign-out is already in progress.');
    pending = true;
    let release: (() => void) | undefined;
    try {
      const home = scope.env.HOME;
      if (!home || !path.isAbsolute(home)) throw new Error('Cannot verify the native Claude home.');
      const native = profile === 'native';
      const target = () => resolveTarget(scope, native, profile, home);
      const { directory, adapters } = await target();
      // Claude distinguishes its ordinary Keychain login from an explicit
      // CLAUDE_CONFIG_DIR, even if the string names the default folder.
      const env = { ...scope.env };
      delete env.CLAUDE_CONFIG_DIR;
      if (!native) env.CLAUDE_CONFIG_DIR = directory;
      const check = async () => {
        const status = await readClaudeLogin(env, scope.executable);
        if (!status || status.configDirectory !== directory) throw new Error(changed);
        return status;
      };
      const verifyIdentity = async () => {
        const login = await check();
        if (!login.loggedIn || login.authMethod !== 'claude.ai' || !login.email) throw new Error(changed);
        const currentKey = accountKey({
          provider: 'claude', profileId: native ? undefined : profile, signedIn: true, email: login.email,
          organizationId: login.orgId ?? undefined, organization: login.orgName ?? undefined, plan: null, windows: [], note: null,
        });
        if (currentKey !== identity) throw new Error(changed);
      };
      await verifyIdentity();
      // A linked file can share credentials even across distinct directories.
      // Inspect the filesystem entry only. Claude alone reads or edits its contents.
      const entry = await lstat(path.join(directory, '.credentials.json')).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw new Error('Cannot verify the Claude credential store.');
        return null;
      });
      if (entry && (!entry.isFile() || entry.nlink !== 1)) throw new Error('This profile uses a shared credential file. Separate the logins before signing out.');
      release = await scope.reserve(native, agent => path.basename(agent.command) === 'claude-agent-acp' &&
        agent.args.length === 0 && Object.keys(agent.env).every(k => k === 'CLAUDE_CONFIG_DIR') &&
        (native ? !agent.env.CLAUDE_CONFIG_DIR : agent.env.CLAUDE_CONFIG_DIR === directory));
      await verifyIdentity();
      const latest = await target();
      if (latest.directory !== directory || JSON.stringify(latest.adapters) !== JSON.stringify(adapters)) throw new Error(changed);
      await new Promise<void>((resolve, reject) => execFile(scope.executable, ['auth', 'logout'],
        { env, cwd: home, timeout: 10_000, maxBuffer: 64 * 1024 }, err =>
          err ? reject(new Error('Claude could not complete sign-out. Refresh Account to check this login.')) : resolve()));
      const after = await readClaudeLogin(env, scope.executable);
      if (!after || after.configDirectory !== directory || after.loggedIn)
        throw new Error('Claude ran sign-out, but its status could not confirm the result. Refresh Account to check this profile.');
    } finally {
      release?.();
      pending = false;
    }
  };
}
