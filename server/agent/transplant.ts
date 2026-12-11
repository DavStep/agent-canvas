// Moving an orchestrator's conversation to another login of the same provider: its transcript is
// copied into that login's home, so the conversation resumes there with its whole history.
//
// Claude Code keeps a session as <home>/projects/<slug of cwd>/<session id>.jsonl; Codex keeps a
// thread as <home>/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl, which `codex resume` and
// the app server find by its id without the home's state database. Each copy:
// - rewrites the recorded working folder when the conversation continues in another folder (the
//   canvas agent's folder differs per login), so the provider and the app still know it;
// - drops Codex reasoning items, whose encrypted content belongs to the account that wrote it;
// - never overwrites a copy that has turns the source lacks (the owner went on writing there):
//   that returns 'diverged', and the switch carries a handoff brief instead.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { findTranscript } from '../adapter/transcript.ts';
import { codexRolloutPath } from '../adapter/codex.ts';

export type CopyResult = { copied: true; file: string } | { copied: false; reason: 'missing' | 'diverged' };

/** Claude Code's folder name for a working folder under projects/. */
export const claudeSlug = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

const lines = (text: string): string[] => text.split('\n').filter(l => l.trim() !== '');

function parse(line: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(line) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch { return null; }
}

/** One transcript line as it continues elsewhere: null to leave it out. Lines that need no
    change are kept byte for byte. */
type Rewrite = (line: string) => string | null;

function claudeRewrite(fromCwd: string, toCwd: string): Rewrite {
  return line => {
    if (fromCwd === toCwd || !line.includes('"cwd"')) return line;
    const v = parse(line);
    if (!v || v.cwd !== fromCwd) return line;
    return JSON.stringify({ ...v, cwd: toCwd });
  };
}

function codexRewrite(fromCwd: string, toCwd: string): Rewrite {
  return line => {
    if (!line.includes('"reasoning"') && (fromCwd === toCwd || !line.includes('"cwd"'))) return line;
    const v = parse(line);
    if (!v) return line;
    const payload = v.payload as Record<string, unknown> | undefined;
    if (v.type === 'response_item' && payload?.type === 'reasoning') return null;
    if (fromCwd !== toCwd && (v.type === 'session_meta' || v.type === 'turn_context') && payload?.cwd === fromCwd) {
      return JSON.stringify({ ...v, payload: { ...payload, cwd: toCwd } });
    }
    return line;
  };
}

/** A line in a form two copies can be compared in, whichever program wrote it. */
const normal = (line: string): string => { const v = parse(line); return v ? JSON.stringify(v) : line; };

/** The lines that carry the conversation (messages, tool calls), not bookkeeping a program adds
    when it opens or closes a session. */
type Turns = (line: string) => boolean;
const claudeTurns: Turns = line => { const t = parse(line)?.type; return t === 'user' || t === 'assistant'; };
const codexTurns: Turns = line => parse(line)?.type === 'response_item';

/** Whether `existing` (already in the target home) holds no turn the source lacks: its turns, put
    through the same rewrite, are where the source's start. */
function contained(existing: string[], source: string[], rewrite: Rewrite, turns: Turns): boolean {
  const pick = (ls: string[]) => ls.filter(turns).map(rewrite).filter((l): l is string => l !== null).map(normal);
  const theirs = pick(existing), ours = pick(source);
  return theirs.length <= ours.length && theirs.every((l, i) => l === ours[i]);
}

async function readIfThere(file: string): Promise<string | null> {
  try { return await fs.readFile(file, 'utf8'); } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, text, { mode: 0o600 });
  try { await fs.rename(tmp, file); } catch (err) { await fs.rm(tmp, { force: true }); throw err; }
}

async function copyInto(source: string, target: string, existing: string | null, rewrite: Rewrite, rewriteBack: Rewrite, turns: Turns): Promise<CopyResult> {
  const from = lines(await fs.readFile(source, 'utf8'));
  // The copy already there is compared as it would read in the source's folder: what the source
  // wrote and what this copy wrote back match whatever folder each ran in.
  const prior = existing === null ? null : await readIfThere(existing);
  if (prior !== null && !contained(lines(prior), from, rewriteBack, turns)) return { copied: false, reason: 'diverged' };
  const out = from.map(rewrite).filter((l): l is string => l !== null);
  await writeAtomic(target, out.join('\n') + '\n');
  if (existing !== null && existing !== target) await fs.rm(existing, { force: true });
  return { copied: true, file: target };
}

export interface CopyRequest { fromHome: string; toHome: string; id: string; fromCwd: string; toCwd: string }

/** Copies a Claude Code session into another config folder (CLAUDE_CONFIG_DIR). */
export async function copyClaudeSession(r: CopyRequest): Promise<CopyResult> {
  const source = await findTranscript(path.join(r.fromHome, 'projects'), r.id);
  if (!source) return { copied: false, reason: 'missing' };
  const existing = await findTranscript(path.join(r.toHome, 'projects'), r.id);
  const target = existing ?? path.join(r.toHome, 'projects', claudeSlug(r.toCwd), `${r.id}.jsonl`);
  return copyInto(source, target, existing, claudeRewrite(r.fromCwd, r.toCwd), claudeRewrite(r.toCwd, r.fromCwd), claudeTurns);
}

const THREAD_ID = /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;

/** A Codex thread's rollout in a home: from its state database, else by its file name. */
export async function findRollout(home: string, id: string): Promise<string | null> {
  const indexed = await codexRolloutPath(home, id).catch(() => null);
  if (indexed && await fs.stat(indexed).then(s => s.isFile(), () => false)) return indexed;
  const root = path.join(home, 'sessions');
  const walk = async (dir: string, depth: number): Promise<string | null> => {
    let names: string[];
    try { names = (await fs.readdir(dir)).sort().reverse(); } catch { return null; }
    for (const name of names) {
      const full = path.join(dir, name);
      if (depth === 3) { if (THREAD_ID.exec(name)?.[1] === id) return full; continue; }
      const hit = await walk(full, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root, 0);
}

/** Copies a Codex thread's rollout into another Codex home (CODEX_HOME), at the same dated path. */
export async function copyCodexThread(r: CopyRequest): Promise<CopyResult> {
  const source = await findRollout(r.fromHome, r.id);
  if (!source) return { copied: false, reason: 'missing' };
  const relative = path.relative(path.join(r.fromHome, 'sessions'), source);
  const dated = relative.startsWith('..') || path.isAbsolute(relative) ? path.basename(source) : relative;
  const existing = await findRollout(r.toHome, r.id);
  const target = existing ?? path.join(r.toHome, 'sessions', dated);
  return copyInto(source, target, existing, codexRewrite(r.fromCwd, r.toCwd), codexRewrite(r.toCwd, r.fromCwd), codexTurns);
}
