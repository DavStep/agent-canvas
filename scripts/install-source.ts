// Before Agent canvas is built and installed (npm run update-app, npm run install-app): is this the
// checkout the owner's work lands in? An install from a side worktree, or from main while finished
// work still sits on a side branch, quietly ships an app without that work (it happened: a voice
// feature on its own branch was installed, then the next update from main dropped it).
//
// Refused unless overridden:
// - running anywhere but the main checkout, or on a branch other than main;
// - a local branch with commits main lacks that are newer than main's last commit.
// Older unmerged branches are listed as a note. `--allow-unmerged` (or AC_ALLOW_UNMERGED=1)
// installs anyway, still listing what is left out. Branches named in the local git config
// `agent-canvas.install-ignore-branch` (one per value) are left out of the check:
//   git config --add agent-canvas.install-ignore-branch <branch>
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAIN = 'main';
export const IGNORE_KEY = 'agent-canvas.install-ignore-branch';
export const ALLOW_FLAG = '--allow-unmerged';

export interface BranchFacts {
  name: string;
  /** Commits on it that main lacks. */
  ahead: number;
  /** Commit time (s) of the newest of those, or null when there are none. */
  newest: number | null;
}

export interface SourceFacts {
  /** The checkout this runs in (git rev-parse --show-toplevel). */
  here: string;
  /** The main checkout (the first entry of git worktree list). */
  mainCheckout: string;
  /** The branch checked out here. */
  branch: string;
  /** Commit time (s) of main's last commit. */
  mainTime: number;
  branches: BranchFacts[];
  ignored: string[];
  allow: boolean;
}

export interface SourceVerdict {
  ok: boolean;
  /** What refuses the install (shown as warnings when overridden). */
  problems: string[];
  /** Worth knowing, never refusing. */
  notes: string[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function checkSource(f: SourceFacts): SourceVerdict {
  const problems: string[] = [];
  const notes: string[] = [];
  if (path.resolve(f.here) !== path.resolve(f.mainCheckout)) {
    problems.push(`This is ${f.here}, not the main checkout (${f.mainCheckout}). Land the work on ${MAIN} and install from there; never install from a side worktree.`);
  } else if (f.branch !== MAIN) {
    problems.push(`The main checkout is on ${f.branch}, not ${MAIN}. Merge it into ${MAIN} first.`);
  }
  const unmerged = f.branches.filter((b) => b.name !== MAIN && b.ahead > 0);
  for (const b of unmerged) {
    const what = `${b.name} (${plural(b.ahead, 'commit')} not in ${MAIN})`;
    if (f.ignored.includes(b.name)) notes.push(`Ignored by ${IGNORE_KEY}: ${what}.`);
    else if (b.newest !== null && b.newest > f.mainTime) problems.push(`${what} is newer than ${MAIN}: this install would leave it out.`);
    else notes.push(`Not in this install, older than ${MAIN}: ${what}.`);
  }
  return { ok: problems.length === 0 || f.allow, problems, notes };
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('/usr/bin/git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function readFacts(cwd: string, allow: boolean): SourceFacts {
  const here = git(cwd, 'rev-parse', '--show-toplevel');
  const mainCheckout = /^worktree (.+)$/m.exec(git(cwd, 'worktree', 'list', '--porcelain'))?.[1] ?? here;
  const branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  const mainTime = Number(git(cwd, 'log', '-1', '--format=%ct', MAIN));
  const names = git(cwd, 'for-each-ref', 'refs/heads', '--format=%(refname:short)').split('\n').filter(Boolean);
  const branches = names.filter((n) => n !== MAIN).map((name): BranchFacts => {
    const ahead = Number(git(cwd, 'rev-list', '--count', `${MAIN}..${name}`));
    const newest = ahead > 0 ? Number(git(cwd, 'log', '-1', '--format=%ct', `${MAIN}..${name}`)) : null;
    return { name, ahead, newest };
  });
  let ignored: string[] = [];
  try { ignored = git(cwd, 'config', '--get-all', IGNORE_KEY).split('\n').filter(Boolean); } catch { /* none set */ }
  return { here, mainCheckout, branch, mainTime, branches, ignored, allow };
}

/** Prints the verdict; returns the exit code. */
export function report(v: SourceVerdict, allow: boolean, out: (line: string) => void): number {
  for (const n of v.notes) out(`install source: note: ${n}`);
  if (v.problems.length === 0) return 0;
  for (const p of v.problems) out(`install source: ${allow ? 'WARNING (overridden)' : 'REFUSED'}: ${p}`);
  if (!allow) out(`install source: merge the work into ${MAIN} first, or run again with ${ALLOW_FLAG} to install without it.`);
  return allow ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const allow = process.argv.includes(ALLOW_FLAG) || process.env.AC_ALLOW_UNMERGED === '1';
  const root = path.resolve(import.meta.dirname, '..');
  process.exit(report(checkSource(readFacts(root, allow)), allow, (l) => process.stderr.write(`${l}\n`)));
}
