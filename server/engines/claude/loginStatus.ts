// The bundled CLI's public auth status command reports the selected login even when quota
// is unsupported. Only these nonsecret fields leave this reader.
import { execFile } from 'node:child_process';
import os from 'node:os';
import type { ProviderAccount } from '../../../shared/account.ts';
import { SIGNED_OUT_BANNER } from '../../../shared/banners.ts';
import { bundledExecutable, unpackedPath } from './sdk.ts';

export interface ClaudeLogin {
  configDirectory?: string | null;
  loggedIn: boolean; authMethod: string | null; email: string | null;
  orgId: string | null; orgName: string | null; tier: string | null;
}
export async function readClaudeLogin(env: Record<string, string>, executable = bundledExecutable()): Promise<ClaudeLogin | null> {
  const exe = executable;
  if (!exe) return null;
  // Signed out can exit nonzero with a valid status. Never forward stdout or stderr as an error.
  const output = await new Promise<string>(resolve => execFile(unpackedPath(exe) ?? exe, ['auth', 'status', '--json'],
    { env, cwd: env.HOME || os.homedir(), timeout: 1800, maxBuffer: 64 * 1024 }, (err, stdout) => resolve(!err || (err.code === 1 && !err.killed) ? stdout : '')));
  try {
    const status = JSON.parse(output);
    if (typeof status?.loggedIn !== 'boolean') return null;
    const field = (name: string) => typeof status[name] === 'string' && status[name].trim() ? status[name].trim() as string : null;
    return { configDirectory: field('configDirectory'), loggedIn: status.loggedIn, authMethod: field('authMethod'), email: field('email'), tier: field('subscriptionType'),
      orgName: field('orgName'), orgId: field('orgId') };
  } catch { return null; }
}

export function confirmClaudeLogin(account: ProviderAccount, login: ClaudeLogin | null): ProviderAccount {
  if (!login) return account;
  if (!login.loggedIn && account.signedIn && account.subscription === false) return account;
  if (!login.loggedIn) return { provider: 'claude', signedIn: false, email: null, plan: null, windows: [], note: SIGNED_OUT_BANNER };
  if (login.authMethod !== 'claude.ai') return account.signedIn && account.subscription === false ? account
    : { provider: 'claude', signedIn: true, subscription: false, email: null, plan: null, windows: [], note: 'The CLI reports a login without subscription details.' };
  const same = account.subscription && !!login.email && account.email === login.email &&
    (!!account.organization && (account.organization === login.orgName || account.organization === login.orgId) ||
      !account.organization && !login.orgName && !login.orgId);
  const tier = (s: string) => s.trim().toLowerCase().replace(/^claude[ _-]+/, '');
  const consistent = same && (!login.tier || !account.plan || tier(login.tier) === tier(account.plan));
  return { provider: 'claude', signedIn: true, subscription: true, email: login.email,
    ...(login.orgId && { organizationId: login.orgId }),
    ...(login.orgName || login.orgId ? { organization: login.orgName ?? login.orgId! } : {}),
    plan: login.tier ?? (same ? account.plan : null), windows: consistent ? account.windows : [],
    ...((account.unavailable || (consistent && account.quotaReadFailed)) && { quotaReadFailed: true }),
    note: consistent ? account.note : null };
}
