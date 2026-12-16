import fs from 'node:fs';
import path from 'node:path';

/** How long a folder's branch is trusted before HEAD is read again. Cards rebuild often. */
const TTL_MS = 5_000;
const MAX_ENTRIES = 500;

const cache = new Map<string, { branch: string | null; at: number }>();

/** The git directory holding HEAD for `dir`: `.git` itself, or the one a worktree's `.git` file names. */
function gitDirOf(dir: string): string | null {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const dotGit = path.join(at, '.git');
    try {
      const st = fs.statSync(dotGit);
      if (st.isDirectory()) return dotGit;
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
        return m ? path.resolve(at, m[1]!) : null;
      }
    } catch { /* not here; look higher */ }
    if (path.dirname(at) === at) return null;
  }
}

function readBranch(dir: string): string | null {
  const gitDir = gitDirOf(dir);
  if (!gitDir) return null;
  try {
    const m = /^ref:\s*refs\/heads\/(.+?)\s*$/.exec(fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8'));
    return m ? m[1]!.slice(0, 200) : null; // a detached HEAD has no branch to show
  } catch {
    return null;
  }
}

/** The checked-out branch of the repository containing `dir`, or null outside git or on a detached HEAD.
    For engines whose provider does not record a branch (ACP agents); read from HEAD, cached briefly. */
export function gitBranchOf(dir: string, now = Date.now()): string | null {
  if (!dir) return null;
  const hit = cache.get(dir);
  if (hit && now - hit.at < TTL_MS) return hit.branch;
  const branch = readBranch(dir);
  if (!hit && cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(dir, { branch, at: now });
  return branch;
}
