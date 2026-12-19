// Reads the Claude app's per-process session status files: <sessionsDir>/<pid>.json.
// Writers do read-modify-write, so a file can be caught half-written ("torn").
// Never opens the <pid>.<hex>.key files that sit beside them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { mapFiles } from './mapFiles.ts';
import { isInternalClaudeSession } from '../engines/claude/internalSession.ts';

export interface RawSession {
  pid: number;
  sessionId: string;
  hostSessionId: string | null;
  cwd: string;
  name: string;
  /** How the app got the name: 'derived' is its own folder-plus-two-letters placeholder, not a title. */
  nameSource: string | null;
  status: string;
  waitingFor: string | null;
  startedAt: number;
  statusUpdatedAt: number;
  procStart: string | null;
}

/** Owned by one polling Store. Only successfully parsed, still-listed files are reusable. */
export type SessionFileCache = Map<string, { stamp: string; raw: RawSession }>;

const SESSION_FILE = /^\d+\.json$/;

/** Last sessionId seen in each file, so a torn file can still be named by its session. */
const knownIds = new Map<string, string>();

/** Drops remembered ids for files of this folder that are no longer listed. */
function pruneKnownIds(sessionsDir: string, listed: Set<string>): void {
  for (const file of knownIds.keys()) {
    if (path.dirname(file) === sessionsDir && !listed.has(path.basename(file))) knownIds.delete(file);
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function toRaw(o: unknown, fileName: string): RawSession | null {
  if (typeof o !== 'object' || o === null) return null;
  const r = o as Record<string, unknown>;
  const sessionId = str(r.sessionId);
  if (!sessionId) return null;
  const startedAt = num(r.startedAt) ?? 0;
  return {
    pid: num(r.pid) ?? Number(fileName.slice(0, -'.json'.length)),
    sessionId,
    hostSessionId: str(r.hostSessionId),
    cwd: str(r.cwd) ?? '',
    name: str(r.name) ?? '',
    nameSource: str(r.nameSource),
    status: str(r.status) ?? '',
    waitingFor: str(r.waitingFor),
    startedAt,
    statusUpdatedAt: num(r.statusUpdatedAt) ?? num(r.updatedAt) ?? startedAt,
    procStart: str(r.procStart),
  };
}

/**
 * Every readable session file, in file-name order. Two files can share a sessionId (a resumed
 * session whose old process has not cleaned up); onePerSession chooses between them once
 * liveness is known.
 */
export async function readSessionFiles(sessionsDir: string, cache?: SessionFileCache): Promise<{ sessions: RawSession[]; torn: string[] }> {
  let names: string[];
  try {
    names = await fs.readdir(sessionsDir);
  } catch {
    cache?.clear();
    pruneKnownIds(sessionsDir, new Set());
    return { sessions: [], torn: [] };
  }
  const listed = new Set(names);
  pruneKnownIds(sessionsDir, listed);
  if (cache) for (const name of cache.keys()) if (!listed.has(name)) cache.delete(name);
  const sessions: RawSession[] = [];
  const torn: string[] = [];
  const results = await mapFiles(names.filter(n => SESSION_FILE.test(n)).sort(), async name => {
    const file = path.join(sessionsDir, name);
    let raw: RawSession | null = null;
    let stamp = '';
    try {
      if (cache) {
        const stat = await fs.stat(file, { bigint: true });
        stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
        const last = cache.get(name);
        if (last?.stamp === stamp) raw = last.raw;
      }
      if (!raw) {
        const text = await fs.readFile(file, 'utf8');
        try { raw = toRaw(JSON.parse(text), name); }
        catch { /* A torn write is retried on the next poll. */ }
      }
    } catch {
      cache?.delete(name);
      return null; // removed between readdir and read: the process exited
    }
    if (!raw) {
      cache?.delete(name);
      return knownIds.get(file) ?? name;
    }
    if (isInternalClaudeSession(raw.sessionId)) {
      cache?.delete(name);
      knownIds.delete(file);
      return null;
    }
    cache?.set(name, { stamp, raw });
    knownIds.set(file, raw.sessionId);
    return raw;
  });
  for (const result of results) {
    if (typeof result === 'string') torn.push(result);
    else if (result) sessions.push(result);
  }
  return { sessions, torn };
}

/** One file per sessionId among the live ones (`alive[i]` belongs to `files[i]`): the larger statusUpdatedAt wins. */
export function onePerSession(files: RawSession[], alive: boolean[]): RawSession[] {
  const bySession = new Map<string, RawSession>();
  for (const [i, raw] of files.entries()) {
    if (!alive[i]) continue;
    const prev = bySession.get(raw.sessionId);
    if (!prev || raw.statusUpdatedAt > prev.statusUpdatedAt) bySession.set(raw.sessionId, raw);
  }
  return [...bySession.values()];
}
