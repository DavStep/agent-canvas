// A stand-in for the CLI with two independent directory-scoped login records.
// It has no provider dependency, network endpoint or access to a real Keychain.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gatherAccounts, interactiveAccounts, verifyStartLogin } from '../electron/accounts.ts';
import { claudeSignOut } from '../electron/claudeSignOut.ts';
import { confirmClaudeLogin, readClaudeLogin } from '../server/engines/claude/loginStatus.ts';
import type { AccountReadRequest, ProviderAccount } from '../shared/account.ts';
import { ACP_PRESETS, type AcpAgentConfig } from '../shared/acp.ts';

export async function signOutFixture() {
  const home = await mkdtemp(path.join(tmpdir(), 'canvas-test-logins-'));
  const native = path.join(home, '.claude'), team = path.join(home, 'studio');
  const exe = path.join(home, 'fixture-cli');
  const env = { HOME: home, PATH: process.env.PATH! };
  const agents = [{ ...ACP_PRESETS[1]!, name: 'Studio login', id: 'studio', env: { CLAUDE_CONFIG_DIR: team } }];
  const reset = Date.now() + 86400000;
  for (const [dir, plan, org] of [[native, 'max', 'Personal'], [team, 'team', 'Studio']] as const) {
    await mkdir(dir);
    await writeFile(path.join(dir, 'login.json'), JSON.stringify({ configDirectory: dir, loggedIn: true, authMethod: 'claude.ai',
      email: 'member@example.com', orgId: org, orgName: org, subscriptionType: plan }));
    await writeFile(path.join(dir, 'history.txt'), 'Synthetic conversation');
  }
  await writeFile(exe, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const native = path.join(process.env.HOME, '.claude');
const dir = process.env.CLAUDE_CONFIG_DIR || native;
if (process.env.CLAUDE_CONFIG_DIR === native) process.exit(2);
const file = path.join(dir, 'login.json');
const login = JSON.parse(fs.readFileSync(file));
const command = process.argv.slice(2).join(' ');
if (command === 'auth status --json') {
  console.log(JSON.stringify(login)); process.exit(login.loggedIn ? 0 : 1);
}
if (command !== 'auth logout') process.exit(3);
if (fs.existsSync(path.join(dir, 'fail'))) { console.error('private fixture diagnostic'); process.exit(4); }
fs.writeFileSync(file, JSON.stringify({ loggedIn: false, configDirectory: dir, authMethod: 'none' }));
`, { mode: 0o700 });
  const read = async (dir?: string) => {
    const base: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, email: 'member@example.com',
      plan: dir ? 'team' : 'max', organization: dir ? 'Studio' : 'Personal', note: null,
      windows: dir ? [{ label: '5 h', usedPercent: 0, resetsAt: reset }, { label: 'Weekly', usedPercent: 47, resetsAt: reset }] : [] };
    return confirmClaudeLogin(base, await readClaudeLogin(dir ? { ...env, CLAUDE_CONFIG_DIR: dir } : env, exe));
  };
  const codex: ProviderAccount = { provider: 'codex', signedIn: true, subscription: true, plan: 'pro', email: 'codex@example.com',
    windows: [{ label: 'Weekly', usedPercent: 100, resetsAt: reset }], note: null };
  const scope = { agents: () => agents, env, executable: exe, reserve: async (_native: boolean, _matches: (agent: AcpAgentConfig) => boolean) => () => {} };
  const engines = { claude: { account: () => read() }, codex: { account: async () => codex } };
  const profiles = { agents: scope.agents, nativeHomes: { claude: native, codex: path.join(home, '.codex') }, read: (_provider: string, dir: string) => read(dir) };
  const reader = interactiveAccounts(engines, profiles, 4000);
  const accounts = (request?: AccountReadRequest) => request ? reader.read(request.mode, () => {}) : gatherAccounts(engines, 4000, profiles);
  return { home, native, team, scope, accounts, signOut: claudeSignOut(scope),
    checkStart: (req: Parameters<typeof verifyStartLogin>[0]) => verifyStartLogin(req, engines, profiles),
    history: (dir: string) => readFile(path.join(dir, 'history.txt'), 'utf8'), close: () => rm(home, { recursive: true, force: true }) };
}
