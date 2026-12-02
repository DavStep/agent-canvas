// What a session's browser may do at its safety level (shared/safety.ts, docs/browser.md). Pure:
// every answer comes from the level, the address and what the owner allowed, never from anything
// a page says. `allow` runs, `ask` goes to the owner on an approval card in the session's chat,
// `refuse` never runs.
import path from 'node:path';
import type { SafetyLevel } from '../../shared/safety.ts';

export type Verdict =
  | { kind: 'allow' }
  | { kind: 'ask'; info?: import('../../shared/approvalInfo.ts').ApprovalInfo; title: string; detail: string; alwaysLabel: string | null; remember: string | null }
  | { kind: 'refuse'; reason: string };

const ALLOW: Verdict = { kind: 'allow' };

/** A host that is this Mac: localhost, a name under .localhost, 127.0.0.0/8 or ::1. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return m !== null && m.slice(1).every((n) => Number(n) <= 255);
}

/** The address as the gate reads it, or why it is no address the browser opens. */
export function parseAddress(raw: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const text = raw.trim();
  if (text === '') return { ok: false, reason: 'An address is needed.' };
  if (text === 'about:blank') return { ok: true, url: new URL('about:blank') };
  let url: URL;
  try {
    // A bare host: loopback gets http, everything else https, as the Browser tab reads one.
    url = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? new URL(text)
      : new URL(`${isLoopbackHost(text.split(/[/:?#]/)[0] ?? '') || /^\[::1\]/.test(text) ? 'http' : 'https'}://${text}`);
  } catch {
    return { ok: false, reason: `${text.slice(0, 200)} is not an address.` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: `Only http and https pages open in the agent's browser (not ${url.protocol}). Serve a local file on localhost to look at it.` };
  }
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'An address with a user name or password in it is not opened.' };
  return { ok: true, url };
}

/** The hosts a session's task names (in the prompts the owner sent): full addresses and bare
    domains. These open without asking in Auto. */
export function taskHosts(text: string): Set<string> {
  const hosts = new Set<string>();
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"'`)\]}]+/gi)) {
    try { hosts.add(new URL(m[0]).hostname.toLowerCase()); } catch { /* not an address */ }
  }
  // A bare domain ("check example.com"): a dotted name ending in letters, not a file name the
  // task mentions (index.html, main.ts) — only names with a known-looking top-level part count.
  for (const m of text.matchAll(/(?<![\w@/.-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|dev|io|app|ai|co|edu|gov|info|me|sh|so|xyz|uk|de|fr|nl|eu|us|ca|au|jp|ch|se|no|es|it|am))(?![\w-])/gi)) {
    hosts.add(m[1]!.toLowerCase());
  }
  return hosts;
}

export interface NavigationContext {
  /** Hosts the session's task names. */
  task: ReadonlySet<string>;
  /** Hosts the owner allowed for this session ("Always allow"). */
  allowed: ReadonlySet<string>;
}

/** Whether the session's browser may go to `url`. Loopback always; beyond it Strict asks every
    time, Auto asks unless the task names the site or the owner allowed it, Turbo never asks. */
export function gateNavigation(level: SafetyLevel, url: URL, ctx: NavigationContext): Verdict {
  if (url.href === 'about:blank') return ALLOW;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'refuse', reason: `Only http and https pages open in the agent's browser (not ${url.protocol}).` };
  const host = url.hostname.toLowerCase();
  if (isLoopbackHost(host)) return ALLOW;
  if (level === 'turbo') return ALLOW;
  const where = `${url.protocol}//${url.host}`;
  if (level === 'strict') {
    return {
      kind: 'ask', title: 'Let the browser open this site?', remember: null, alwaysLabel: null,
      info: {kind:'network', host, target:url.href, action:`Open ${host} in the agent’s browser.`, trigger:'Strict asks before opening a site outside localhost.'},
      detail: `${url.href.slice(0, 500)}\n\nStrict: the agent's browser opens localhost without asking; every other site needs your approval. The browser has its own empty profile: none of your sign-ins, cookies or passwords.`,
    };
  }
  if (ctx.allowed.has(host) || ctx.task.has(host)) return ALLOW;
  return {
    kind: 'ask', title: 'Let the browser open this site?', remember: host, alwaysLabel: `${host}, for this session`,
    info: {kind:'network', host, target:url.href, action:`Open ${host} in the agent’s browser.`, trigger:'This host is outside the sites named or already allowed for this task.'},
    detail: `${url.href.slice(0, 500)}\n\nThe task does not name ${where}. The browser has its own empty profile: none of your sign-ins, cookies or passwords.`,
  };
}

/** Whether a navigation the page itself starts (a link, a redirect, a script) goes through. It
    never asks: the page is not the owner's voice. What `gateNavigation` would ask about is
    stopped, and the agent may open the address itself, which asks. */
export function gatePageNavigation(level: SafetyLevel, url: URL, ctx: NavigationContext): boolean {
  if (url.protocol === 'about:' || url.protocol === 'blob:' || url.protocol === 'data:') return true;
  return gateNavigation(level, url, ctx).kind === 'allow';
}

/** Running a script inside the driven page. Claude Code asks about it itself, by the session's
    permission mode (the tool is not pre-allowed); for Codex and ACP agents the desk stands in:
    Turbo runs it, Strict asks each time, Auto asks once per origin. */
export function gateScript(level: SafetyLevel, provider: 'claude' | 'codex' | 'acp', pageUrl: string, script: string, allowedOrigins: ReadonlySet<string>): Verdict {
  if (provider === 'claude' || level === 'turbo') return ALLOW;
  let origin = 'this page';
  try { const u = new URL(pageUrl); origin = u.protocol === 'about:' ? 'a blank page' : u.host || pageUrl; } catch { /* keep the words */ }
  if (level !== 'strict' && allowedOrigins.has(origin)) return ALLOW;
  return {
    kind: 'ask', title: 'Run this script in the page?', remember: level === 'strict' ? null : origin,
    alwaysLabel: level === 'strict' ? null : `scripts on ${origin}, for this session`,
    info: {kind:'other', action:`Execute JavaScript inside ${origin} in the agent’s browser.`, arguments:script, target:origin,
      trigger: level === 'strict' ? 'Strict asks before each browser script.' : 'Running scripts on this origin requires approval.'},
    detail: `${script.length > 1500 ? `${script.slice(0, 1500)}…` : script}\n\nIt runs inside ${origin} in the agent's browser, not in Agent canvas.`,
  };
}

/** Whether `file` is inside one of `roots` (all real paths). Uploads come only from the session's
    own folder or its artifacts folder. */
export function insideRoots(file: string, roots: readonly string[]): boolean {
  const f = path.resolve(file);
  return roots.some((root) => {
    const r = path.resolve(root);
    return f === r || f.startsWith(r + path.sep);
  });
}

/** Launching a build of Agent canvas from a checkout runs that checkout's code, unsandboxed, so
    it must be the session's own folder (or contain it, or sit inside it), and Strict asks. The
    installed app is the owner's own and opens as a demo with a throwaway profile at any level. */
export function gateLaunch(level: SafetyLevel, build: 'installed' | 'packaged' | 'dev', checkout: string | null, cwd: string): Verdict {
  if (build === 'installed') return ALLOW;
  if (checkout === null) return { kind: 'refuse', reason: 'A dev or packaged build needs the checkout it is in.' };
  const a = path.resolve(checkout);
  const b = path.resolve(cwd);
  const related = a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);
  if (!related) return { kind: 'refuse', reason: `${a} is not this session's folder (${b}): a session launches builds only from its own checkout.` };
  if (level !== 'strict') return ALLOW;
  return {
    kind: 'ask', title: 'Launch this build of Agent canvas?', remember: null, alwaysLabel: null,
    info: {kind:'other', target:a, outsideSandbox:true, action:`Launch the ${build} build from ${a} outside the sandbox.`, trigger:'Strict asks before running code from a checkout.'},
    detail: `${a} (${build} build)\n\nStrict: it runs this checkout's code outside the sandbox, as a separate demo instance with a throwaway profile.`,
  };
}
