import os from 'node:os';
import path from 'node:path';

/** Variables a provider's child process may see: the basics, the ssh agent (git over ssh),
    proxies and extra CA certificates (MCP servers and tools behind a proxy). Nothing starting
    CLAUDE_CODE_ or ANTHROPIC_, and not CLAUDECODE, is passed, so this app's own environment never
    steers the child. PATH is set separately (see childEnv). */
const CHILD_ENV = [
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'TERM',
  'SSH_AUTH_SOCK',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE',
] as const;

/** Where tools are usually installed, added to the app's own PATH when the login shell's is not known. */
const usualBins = (home: string) => ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin')];

/** The environment children get. A Dock launch has launchd's PATH (/usr/bin:/bin:…), so the
    login shell's PATH (asked once at start, see loginShellFacts) is used when known, else the
    app's own PATH plus the usual install folders: npx, uvx, Homebrew and nvm tools then work. */
export function childEnv(env: NodeJS.ProcessEnv, loginPath: string | null = null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of CHILD_ENV) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  if (loginPath) {
    out.PATH = loginPath;
  } else {
    const parts = (env.PATH ?? '').split(':').filter((p) => p !== '');
    for (const bin of usualBins(env.HOME || os.homedir())) if (!parts.includes(bin)) parts.push(bin);
    out.PATH = parts.join(':');
  }
  return out;
}
