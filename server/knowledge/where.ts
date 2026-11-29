// Which project a folder's knowledge belongs to, and the words that identify the owner on this Mac
// (kept out of every entry by the scan). Both ask git, never the network.
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { projectFolders } from '../agent/projectFolders.ts';

const run = promisify(execFile);
const GIT = '/usr/bin/git';

/** A checkout and its worktrees share one store, in the main checkout (the first worktree git
    lists); a folder inside a git work tree keeps its entries in the repository. */
export async function projectOf(folder: string): Promise<{ root: string; repo: boolean }> {
  const [root] = await projectFolders(folder);
  let repo = false;
  try {
    const { stdout } = await run(GIT, ['-C', root!, 'rev-parse', '--is-inside-work-tree'], { timeout: 3000 });
    repo = stdout.trim() === 'true';
  } catch { /* not a repository */ }
  return { root: root!, repo };
}

/** The owner's email and name from git, the account name and the home folder. */
export async function ownerWords(): Promise<string[]> {
  const words = new Set<string>();
  const info = os.userInfo();
  words.add(info.username);
  words.add(os.homedir());
  for (const key of ['user.email', 'user.name']) {
    try {
      const { stdout } = await run(GIT, ['config', '--global', key], { timeout: 3000 });
      if (stdout.trim() !== '') words.add(stdout.trim());
    } catch { /* not set */ }
  }
  return [...words].filter((w) => w.length >= 4);
}
