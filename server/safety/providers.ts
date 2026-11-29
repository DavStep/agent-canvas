// What Strict asks of each provider's own sandbox: the settings Claude Code's sandbox takes, and
// the permissions profile Codex's takes. Both are Seatbelt on macOS, run by the provider itself;
// both get the same list of secrets as Agent canvas's own profile (profile.ts).
import { SECRET_HOME_DIRS, SECRET_HOME_FILES } from './profile.ts';

/** .env files and private keys anywhere under the home folder, as the providers' globs. Neither
    provider can except the session's own folder from a glob, so its .env is hidden too. */
const HOME_GLOBS = ['**/.env', '**/.env.*', '**/.envrc', '**/*.pem', '**/*.p12', '**/*.pfx', '**/id_rsa*', '**/id_ed25519*', '**/id_ecdsa*', '**/*.keychain-db'];

/** Claude Code's own data that a session must still read to run at all. */
const CLAUDE_OWN = new Set(['.claude']);

/** The `sandbox` option of a Strict Claude session (Agent SDK `Options.sandbox`): commands run in
    Claude Code's sandbox or not at all, write only in the session folder and temp, read no
    secrets, and reach no network. */
export function claudeStrictSandbox(): {
  enabled: true; failIfUnavailable: true; autoAllowBashIfSandboxed: false; allowUnsandboxedCommands: false;
  filesystem: { denyRead: string[] };
  network: { allowedDomains: string[]; strictAllowlist: true; allowLocalBinding: false; allowAllUnixSockets: false };
} {
  return {
    enabled: true,
    // Without the sandbox the session ends with an error instead of running commands unsandboxed.
    failIfUnavailable: true,
    // Every command still asks: the sandbox is the second line, not a reason to stop asking.
    autoAllowBashIfSandboxed: false,
    // The model cannot ask to retry a command outside the sandbox.
    allowUnsandboxedCommands: false,
    filesystem: { denyRead: claudeSecretPaths() },
    // No domain is allowed, and a host outside the (empty) list is refused, never asked about.
    network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false, allowAllUnixSockets: false },
  };
}

function claudeSecretPaths(): string[] {
  return [
    ...SECRET_HOME_DIRS.filter((d) => !CLAUDE_OWN.has(d)).map((d) => `~/${d}`),
    ...SECRET_HOME_FILES.map((f) => `~/${f}`),
    ...HOME_GLOBS.map((g) => `~/${g}`),
    '/Library/Keychains',
  ];
}

/** Deny rules for Claude's own Read tool, which the sandbox does not cover: the same secrets. */
export function claudeStrictDenyRules(): string[] {
  return [
    ...SECRET_HOME_DIRS.filter((d) => !CLAUDE_OWN.has(d)).map((d) => `Read(~/${d}/**)`),
    ...SECRET_HOME_FILES.map((f) => `Read(~/${f})`),
    ...HOME_GLOBS.map((g) => `Read(~/${g})`),
    'Read(//Library/Keychains/**)',
  ];
}

export const CODEX_STRICT_PROFILE = 'agent-canvas-strict';
export const CODEX_STRICT_READ_PROFILE = 'agent-canvas-strict-read';

/** Codex's own data that its sandboxed commands may still need. */
const CODEX_OWN = new Set(['.codex']);

/** The permissions profile of a Strict Codex session, as the `config` of thread/start and
    thread/resume takes it (Codex's `[permissions.<name>]` tables): the built-in workspace profile
    (writes in the session folder and temp, .git read-only) or the read-only one, with reads of
    secrets denied and the network off. */
export function codexStrictProfile(home: string, readOnly: boolean): Record<string, unknown> {
  const deny = (p: string): [string, string] => [p, 'deny'];
  return {
    description: 'Agent canvas Strict: review each action, no secrets, no network',
    extends: readOnly ? ':read-only' : ':workspace',
    filesystem: Object.fromEntries([
      ...SECRET_HOME_DIRS.filter((d) => !CODEX_OWN.has(d)).map((d) => deny(`${home}/${d}`)),
      ...SECRET_HOME_FILES.map((f) => deny(`${home}/${f}`)),
      ...HOME_GLOBS.map((g) => deny(`${home}/${g}`)),
      deny('/Library/Keychains'),
    ]),
    network: { enabled: false },
  };
}

/** What a Strict Codex thread starts or resumes with, beside its folder and model. */
export function codexStrictStart(home: string, readOnly: boolean): { approvalPolicy: 'untrusted'; permissions: string; config: Record<string, unknown> } {
  return {
    approvalPolicy: 'untrusted',
    permissions: readOnly ? CODEX_STRICT_READ_PROFILE : CODEX_STRICT_PROFILE,
    // Both profiles are defined on the thread, so a later turn can switch between them by name.
    config: {
      [`permissions.${CODEX_STRICT_PROFILE}`]: codexStrictProfile(home, false),
      [`permissions.${CODEX_STRICT_READ_PROFILE}`]: codexStrictProfile(home, true),
    },
  };
}
