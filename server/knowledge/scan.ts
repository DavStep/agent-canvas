// The check every knowledge entry passes before it is stored, and again whenever the store reads a
// file it did not write (an agent's file, an edit in git): no secrets (keys, tokens, passwords,
// private key blocks, .env-style assignments), no personal details (email addresses, the owner's
// account name), and, for entries kept in a repository, no machine-local absolute paths. A
// finding names the line and the kind of thing found, never the value itself, so the refusal can
// be shown and logged without repeating the secret.

export type FindingKind = 'secret' | 'personal' | 'path';
export interface Finding { kind: FindingKind; what: string; line: number }

export interface ScanContext {
  /** The entry lives in a repository, so it may be published: no machine-local paths. */
  inRepo: boolean;
  /** Words that identify the owner on this Mac (their email, account name, home folder), matched
      whole and ignoring case. Empty strings and very short words are ignored. */
  personal?: string[];
}

/** Named token formats, each specific enough to need no other check. */
const TOKENS: [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/, 'a private key block'],
  [/\bsk-ant-[A-Za-z0-9_-]{16,}/, 'an Anthropic API key'],
  [/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/, 'an API key (sk-…)'],
  [/\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  [/\bglpat-[A-Za-z0-9_-]{20,}/, 'a GitLab token'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google API key'],
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/, 'a Stripe key'],
  [/\bnpm_[A-Za-z0-9]{36}\b/, 'an npm token'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a JSON web token'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/, 'a bearer token'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i, 'a password in a URL'],
];

/** NAME=value as a .env file or a shell export writes it, where the name says it is secret. */
const ENV_ASSIGN = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|PASS|CREDENTIAL|AUTH|PRIVATE|SESSION|COOKIE|DSN)/i;
/** "password: hunter22", "api_key = …" in prose or config. */
const SECRET_FIELD = /\b(password|passwd|passphrase|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token|client[_-]?secret)\b["']?\s*[:=]\s*["']?([^\s"'`,;]+)/gi;

/** Values that stand for a secret without being one. */
function placeholder(raw: string): boolean {
  const v = raw.trim().replace(/^["'`]|["'`]$/g, '').trim();
  if (v === '' || v.length < 4) return true;
  if (/^(?:<[^>]*>|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\{\{[^}]*\}\}|\[[^\]]*\]|%[A-Za-z_]+%)$/.test(v)) return true;
  if (/^(?:x+|\*+|\.+|-+|_+|•+|redacted|changeme|change-me|placeholder|example|none|null|undefined|empty|todo|secret|password|true|false)$/i.test(v)) return true;
  if (/^(?:your|my|the|a|an)[-_ ]/i.test(v) || /(?:here|goes-here|example)$/i.test(v)) return true;
  if (/^(?:process\.env|os\.environ|env\.|getenv|keychain|security\s)/i.test(v)) return true;
  return false;
}

/** Looks like a password or key rather than a word: long enough, and not plain lowercase prose. */
function secretish(v: string): boolean {
  if (placeholder(v) || v.length < 8) return false;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
  return classes >= 2;
}

function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}

/** A long random-looking run (a token without a known prefix). Hex up to 64 characters is left
    alone, since commit hashes and checksums are ordinary in notes. */
function randomToken(word: string): boolean {
  const w = word.replace(/^[("'`[]+|[)"'`\].,:;]+$/g, '');
  if (w.length < 32 || !/^[A-Za-z0-9_\-+/=]+$/.test(w)) return false;
  if (/^[0-9a-f]+$/i.test(w) && w.length <= 64) return false;
  if (w.includes('/') && !/[+=]/.test(w)) return false; // a path, not base64
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((r) => r.test(w)).length;
  return classes === 3 && entropy(w) > 4.2;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** Addresses that belong to nobody: no-reply senders and the documentation domains. */
const PUBLIC_EMAIL = /^(?:no-?reply@|[^@]+@(?:users\.noreply\.github\.com|example\.(?:com|org|net)|[a-z0-9-]+\.example)$)/i;

/** Absolute paths that only mean something on this Mac (and often name its user). */
const LOCAL_PATH = /(?:^|[\s"'`(=:])(?:file:\/\/)?(\/Users\/[^\s/"'`)]+|\/home\/[^\s/"'`)]+|\/private\/(?:var|tmp)\/|\/var\/folders\/|\/tmp\/[^\s"'`)]|\/Volumes\/[^\s"'`)]+|[A-Za-z]:\\Users\\)/;

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first problem in `text`, or null when it may be stored. */
export function scanText(text: string, ctx: ScanContext): Finding | null {
  const personal = (ctx.personal ?? []).map((p) => p.trim()).filter((p) => p.length >= 4);
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const at = i + 1;
    for (const [re, what] of TOKENS) if (re.test(line)) return { kind: 'secret', what, line: at };
    const env = ENV_ASSIGN.exec(line);
    if (env && SECRET_NAME.test(env[1]!) && !placeholder(env[2]!.replace(/\s+#.*$/, ''))) {
      return { kind: 'secret', what: `a secret assignment (${env[1]}=…)`, line: at };
    }
    for (const m of line.matchAll(SECRET_FIELD)) {
      if (secretish(m[2]!)) return { kind: 'secret', what: `a ${m[1]!.toLowerCase()} value`, line: at };
    }
    if (line.split(/\s+/).some(randomToken)) return { kind: 'secret', what: 'a long random string that looks like a token', line: at };
    for (const m of line.matchAll(EMAIL)) {
      if (!PUBLIC_EMAIL.test(m[0])) return { kind: 'personal', what: 'an email address', line: at };
    }
    for (const p of personal) {
      const re = p.includes('/') ? new RegExp(escape(p), 'i') : new RegExp(`(?:^|[^A-Za-z0-9])${escape(p)}(?:$|[^A-Za-z0-9])`, 'i');
      if (re.test(line)) return { kind: 'personal', what: "the owner's name, account or home folder", line: at };
    }
    if (ctx.inRepo && LOCAL_PATH.test(line)) return { kind: 'path', what: 'a machine-local absolute path', line: at };
  }
  return null;
}

/** The refusal the agent or the owner reads; `part` names where it was ("the title") instead of a line. */
export function refusal(f: Finding, part?: string): string {
  const why = f.kind === 'secret'
    ? 'secrets never go in the knowledge base; keep it in the keychain or an ignored .env and describe it without its value'
    : f.kind === 'personal'
      ? "personal details stay out of the knowledge base; say \"the owner\" instead"
      : 'entries in a repository may be published; use a path relative to the project, or ~/ for the home folder';
  return `Refused: ${part ?? `line ${f.line}`} contains ${f.what}. ${why[0]!.toUpperCase()}${why.slice(1)}.`;
}
