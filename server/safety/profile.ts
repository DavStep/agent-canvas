// The macOS sandbox profile (Seatbelt, SBPL) a Strict session's commands run under when the
// provider has no sandbox of its own to do it (ACP agents' terminals). Everything is denied
// unless allowed here: reads are open except where secrets live, writes are confined to the
// session's folder and its own temp folder, and there is no network at all.
// Pure: the caller resolves real paths (Seatbelt matches the real path, so /tmp must be given
// as /private/tmp) and decides the folders; see sandbox.ts.

export interface StrictProfileInput {
  /** The session's folder, as a real path. Readable and writable. */
  cwd: string;
  /** The owner's home folder, as a real path: where the secrets below are looked for. */
  home: string;
  /** The session's own temp folder, as a real path (TMPDIR points here). Writable. */
  tmp: string;
  /** More writable folders, as real paths: a worktree's git folders (gitFolders in sandbox.ts). */
  writable?: string[];
  /** Paths inside the writable folders that stay read-only, as real paths: git's hooks and
      config (a hook or a config line written from inside the sandbox would run later, outside
      it, the next time the owner uses git there). */
  guarded?: string[];
}

/** Folders under the home folder whose contents no sandboxed command may read: keys, cloud and
    registry credentials, password stores, browsers' and agents' own sign-ins. */
export const SECRET_HOME_DIRS = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.config/gcloud', '.config/gh', '.config/op', '.config/hub',
  '.password-store', '.1password', '.terraform.d', '.oci', '.fly', '.vercel', '.netlify', '.railway', '.heroku',
  '.claude', '.codex', '.gemini', '.cursor', '.agent-canvas',
  'Library/Keychains', 'Library/Cookies', 'Library/Application Support/Google/Chrome', 'Library/Application Support/Firefox',
  'Library/Application Support/1Password', 'Library/Application Support/com.apple.TCC', 'Library/Group Containers',
  'Library/Mail', 'Library/Messages', 'Library/Safari', 'Library/Containers',
];
/** Files in the home folder itself that hold tokens. */
export const SECRET_HOME_FILES = ['.netrc', '.npmrc', '.pypirc', '.git-credentials', '.yarnrc.yml', '.pgpass', '.my.cnf', '.boto', '.s3cfg', '.vault-token'];
/** File names that are secrets wherever they lie outside the session's folder: other projects'
    .env files, private keys, keychains. Regular expressions over the whole path. */
export const SECRET_NAME_PATTERNS = [
  String.raw`/\.env$`, String.raw`/\.env\.[^/]*$`, String.raw`/\.envrc$`,
  String.raw`/id_(rsa|dsa|ecdsa|ed25519)[^/]*$`, String.raw`\.pem$`, String.raw`\.p12$`, String.raw`\.pfx$`,
  String.raw`\.keychain(-db)?$`, String.raw`/credentials\.json$`, String.raw`/\.git-credentials$`,
];
/** System-wide keychains and the like. */
const SECRET_SYSTEM_DIRS = ['/Library/Keychains', '/private/var/db/dslocal', '/private/etc/sudoers.d'];

/** A path as an SBPL string literal. */
export function sbplString(value: string): string {
  if (/[\u0000-\u001f]/.test(value)) throw new Error('A sandbox path cannot contain control characters');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** A regular expression as an SBPL regex literal (#"…"). */
const sbplRegex = (source: string): string => `#"${source.replace(/"/g, '\\"')}"`;

export function strictProfile(input: StrictProfileInput): string {
  const { cwd, home, tmp } = input;
  for (const p of [cwd, home, tmp, ...(input.writable ?? []), ...(input.guarded ?? [])]) {
    if (!p.startsWith('/')) throw new Error(`A sandbox path must be absolute: ${p}`);
  }
  const writable = [cwd, tmp, ...(input.writable ?? [])];
  const lines = [
    '(version 1)',
    '(deny default)',
    '',
    '; Processes: commands start others, all under this same profile.',
    '(allow process-exec)',
    '(allow process-fork)',
    '(allow signal (target same-sandbox))',
    '(allow process-info* (target same-sandbox))',
    '(allow sysctl-read)',
    '(allow ipc-posix-sem)',
    '(allow ipc-posix-shm-read*)',
    '(allow pseudo-tty)',
    '(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))',
    '',
    '; The few system services ordinary tools need (user lookup, logging, preferences, file',
    '; events, temp folders). Not the keychain: securityd and its helpers are not in this list.',
    ...[
      'com.apple.system.opendirectoryd.libinfo', 'com.apple.system.opendirectoryd.membership', 'com.apple.system.logger',
      'com.apple.system.notification_center', 'com.apple.logd', 'com.apple.diagnosticd', 'com.apple.cfprefsd.daemon',
      'com.apple.cfprefsd.agent', 'com.apple.FSEvents', 'com.apple.bsd.dirhelper', 'com.apple.PowerManagement.control',
      'com.apple.coreservices.launchservicesd', 'com.apple.lsd.mapdb', 'com.apple.analyticsd',
    ].map((name) => `(allow mach-lookup (global-name ${sbplString(name)}))`),
    '',
    '; Reads: everything, except where secrets live.',
    '(allow file-read*)',
    ...SECRET_HOME_DIRS.map((d) => `(deny file-read* (subpath ${sbplString(`${home}/${d}`)}))`),
    ...SECRET_HOME_FILES.map((f) => `(deny file-read* (literal ${sbplString(`${home}/${f}`)}))`),
    ...SECRET_SYSTEM_DIRS.map((d) => `(deny file-read* (subpath ${sbplString(d)}))`),
    ...SECRET_NAME_PATTERNS.map((r) => `(deny file-read* (regex ${sbplRegex(r)}))`),
    '; The session reads its own folder whole, its own .env included (later rules win).',
    `(allow file-read* (subpath ${sbplString(cwd)}))`,
    `(allow file-read* (subpath ${sbplString(tmp)}))`,
    '',
    '; Writes: the session folder, its temp folder, and the null and terminal devices.',
    ...writable.map((p) => `(allow file-write* (subpath ${sbplString(p)}))`),
    '(allow file-write-data (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (literal "/dev/tty"))',
    '(allow file-write* file-ioctl (regex #"^/dev/ttys[0-9]+$") (literal "/dev/ptmx"))',
    '(allow file-ioctl (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))',
    ...(input.guarded ?? []).flatMap((p) => [`(deny file-write* (subpath ${sbplString(p)}))`]),
    '',
    '; Network: none. No outbound or inbound connections, no name lookups, no local sockets.',
    '(deny network*)',
    '',
  ];
  return lines.join('\n');
}

const inside = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/** Whether the profile above would refuse a read of `file` (a real path): the same rules in
    JavaScript, for file reads an agent asks the app itself to do (ACP fs/read_text_file). */
export function isSecretPath(file: string, where: { cwd: string; home: string }): boolean {
  if (inside(file, where.cwd)) return false;
  if (SECRET_HOME_DIRS.some((d) => inside(file, `${where.home}/${d}`))) return true;
  if (SECRET_HOME_FILES.some((f) => file === `${where.home}/${f}`)) return true;
  if (SECRET_SYSTEM_DIRS.some((d) => inside(file, d))) return true;
  return SECRET_NAME_PATTERNS.some((r) => new RegExp(r).test(file));
}
