// Before Agent canvas is built and installed (npm run update-app, npm run install-app): is this the
// checkout the owner's work lands in? An install from a side worktree, or from main while finished
// work still sits on a side branch, quietly ships an app without that work (it happened: a voice
// feature on its own branch was installed, then the next update from main dropped it).
//
// Refused unless overridden:
// - running anywhere but the main checkout, or on a branch other than main;
// - a local branch with commits main lacks that are newer than main's last commit;
// - build inputs with uncommitted changes: a session still at work, whose half-done edits would be
//   built into the app (tests, docs and mockups don't count).
// - WORK.txt in the main checkout (scripts/workLedger.ts), where agents note what they left on a
//   branch: pending work outside main or an unverifiable pending branch, one marked done whose branch still has commits main lacks, or a
//   line that cannot be read. `--allow-pending` (or AC_ALLOW_PENDING=1) installs anyway, naming them.
// Older unmerged branches are listed as a note. `--allow-unmerged` (or AC_ALLOW_UNMERGED=1)
// installs anyway, still listing what is left out; `--allow-dirty` (or AC_ALLOW_DIRTY=1) builds the
// uncommitted changes anyway, still naming them. Branches named in the local git config
// `agent-canvas.install-ignore-branch` (one per value) are left out of the check:
//   git config --add agent-canvas.install-ignore-branch <branch>
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LEDGER_FILE, readLedger, type Ledger } from './workLedger.ts';

import pkg from '../package.json' with { type: 'json' };
import { requireInstallable } from './bundle-version.ts';
import { APP_BUNDLE } from './install-plan.ts';

export const MAIN = 'main';
export const IGNORE_KEY = 'agent-canvas.install-ignore-branch';
export const ALLOW_FLAG = '--allow-unmerged';
export const ALLOW_DIRTY_FLAG = '--allow-dirty';
export const ALLOW_PENDING_FLAG = '--allow-pending';
/** What the app is built from (electron/appUpdate.ts BUILD_INPUTS), tests and fixtures left out. */
const INPUTS = ['web', 'electron', 'server', 'shared', 'build', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'electron-builder.yml', 'scripts/build-electron.ts', 'scripts/package-mac.ts', ':(exclude,glob)**/*.test.*', ':(exclude,glob)**/fixtures/**'];

export interface BranchFacts {
  name: string;
  /** Commits on it that main lacks. */
  ahead: number;
  /** Commit time (s) of the newest of those, or null when there are none. */
  newest: number | null;
  /** True only after checking all registered worktrees for this pending branch. */
  cleanPendingCheckout?: boolean;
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
  /** Build inputs with uncommitted changes. */
  dirty: string[];
  /** WORK.txt: what agents say they left on branches. */
  ledger: Ledger;
  allow: boolean;
  allowDirty: boolean;
  allowPending: boolean;
}

export interface SourceVerdict {
  ok: boolean;
  /** What refuses the install. */
  problems: string[];
  /** Problems let through by an override, still shown. */
  warnings: string[];
  /** The flags that would let the problems through. */
  overrides: string[];
  /** Worth knowing, never refusing. */
  notes: string[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function ledgerBlocks(status: 'pending' | 'done', branch: BranchFacts | undefined): boolean {
  if (status === 'done') return (branch?.ahead ?? 0) > 0;
  return branch?.ahead !== 0 || !branch.cleanPendingCheckout;
}

export function checkSource(f: SourceFacts): SourceVerdict {
  const problems: string[] = [];
  const warnings: string[] = [];
  const overrides: string[] = [];
  const notes: string[] = [];
  const unsafe = (allowed: boolean, flag: string, what: string) => {
    if (allowed) { warnings.push(what); return; }
    problems.push(what);
    if (!overrides.includes(flag)) overrides.push(flag);
  };
  if (path.resolve(f.here) !== path.resolve(f.mainCheckout)) {
    unsafe(f.allow, ALLOW_FLAG, `This is ${f.here}, not the main checkout (${f.mainCheckout}). Land the work on ${MAIN} and install from there; never install from a side worktree.`);
  } else if (f.branch !== MAIN) {
    unsafe(f.allow, ALLOW_FLAG, `The main checkout is on ${f.branch}, not ${MAIN}. Merge it into ${MAIN} first.`);
  }
  const unmerged = f.branches.filter((b) => b.name !== MAIN && b.ahead > 0);
  for (const b of unmerged) {
    const what = `${b.name} (${plural(b.ahead, 'commit')} not in ${MAIN})`;
    if (f.ignored.includes(b.name)) notes.push(`Ignored by ${IGNORE_KEY}: ${what}.`);
    else if (b.newest !== null && b.newest > f.mainTime) unsafe(f.allow, ALLOW_FLAG, `${what} is newer than ${MAIN}: this install would leave it out.`);
    else notes.push(`Not in this install, older than ${MAIN}: ${what}.`);
  }
  if (f.dirty.length > 0) {
    const shown = f.dirty.slice(0, 8).join(', ') + (f.dirty.length > 8 ? `, and ${f.dirty.length - 8} more` : '');
    unsafe(f.allowDirty, ALLOW_DIRTY_FLAG, `${plural(f.dirty.length, 'build input')} ${f.dirty.length === 1 ? 'has' : 'have'} uncommitted changes (a session may still be at work on them): ${shown}. Commit them, or wait for that session to finish.`);
  }
  for (const e of f.ledger.entries) {
    const b = f.branches.find((x) => x.name === e.branch);
    if (e.status === 'pending' && !ledgerBlocks(e.status, b)) {
      notes.push(`${LEDGER_FILE}: ${e.branch} is pending with no outstanding changes. Its note is kept.`);
    } else if (e.status === 'pending') {
      unsafe(f.allowPending, ALLOW_PENDING_FLAG, `${LEDGER_FILE}: ${e.branch} is still pending: ${e.note} Finish it and land it on ${MAIN}, then mark it done (npm run work -- ${e.branch} done "…").`);
    } else if (b && ledgerBlocks(e.status, b)) {
      unsafe(f.allowPending, ALLOW_PENDING_FLAG, `${LEDGER_FILE}: ${e.branch} is marked done, but ${plural(b.ahead, 'commit')} on it ${b.ahead === 1 ? 'is' : 'are'} not in ${MAIN}: merge it first.`);
    } else {
      notes.push(`${LEDGER_FILE}: ${e.branch} is done and on ${MAIN}.`);
    }
  }
  for (const u of f.ledger.unreadable) {
    unsafe(f.allowPending, ALLOW_PENDING_FLAG, `${LEDGER_FILE} line ${u.line} is not "<branch> | pending|done | <note>": ${u.text}`);
  }
  return { ok: problems.length === 0, problems, warnings, overrides, notes };
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('/usr/bin/git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Paths in `git status --porcelain -z` output (a rename's source path is left out). */
export function statusPaths(z: string): string[] {
  const out: string[] = [];
  const parts = z.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    if (e.length <= 3) continue;
    out.push(e.slice(3));
    if (e[0] === 'R' || e[0] === 'C') i++;
  }
  return out;
}

export function readFacts(cwd: string, allow: boolean, allowDirty = false, allowPending = false): SourceFacts {
  const here = git(cwd, 'rev-parse', '--show-toplevel');
  const worktrees = execFileSync('/usr/bin/git', ['worktree', 'list', '--porcelain', '-z'], { cwd, encoding: 'utf8' })
    .split('\0\0').filter(Boolean).map(record => {
      const fields = record.split('\0');
      return {
        dir: fields[0]!.slice('worktree '.length),
        branch: fields.find(field => field.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length),
      };
    });
  const mainCheckout = worktrees[0]!.dir;
  const ledger = readLedger(mainCheckout);
  const branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  const mainTime = Number(git(cwd, 'log', '-1', '--format=%ct', MAIN));
  const names = git(cwd, 'for-each-ref', 'refs/heads', '--format=%(refname:short)').split('\n').filter(Boolean);
  const branches = names.filter((n) => n !== MAIN).map((name): BranchFacts => {
    const ahead = Number(git(cwd, 'rev-list', '--count', `${MAIN}..${name}`));
    const newest = ahead > 0 ? Number(git(cwd, 'log', '-1', '--format=%ct', `${MAIN}..${name}`)) : null;
    const facts: BranchFacts = { name, ahead, newest };
    if (ahead === 0 && ledger.entries.some(entry => entry.branch === name && entry.status === 'pending')) {
      const checkouts = worktrees.filter(w => w.branch === name);
      try {
        // Linked dependency directories in side worktrees can appear as untracked symlinks.
        facts.cleanPendingCheckout = checkouts.length > 0 && checkouts.every(w => {
          if (git(w.dir, 'symbolic-ref', 'HEAD') !== `refs/heads/${name}`) return false;
          const status = execFileSync('/usr/bin/git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
            { cwd: w.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          return status.split('\0').every(entry =>
            !entry || (entry.startsWith('?? ') && path.basename(entry.slice(3)) === 'node_modules'));
        });
      } catch { /* An inaccessible checkout cannot establish that the pending work is on main. */ }
    }
    return facts;
  });
  let ignored: string[] = [];
  try { ignored = git(cwd, 'config', '--get-all', IGNORE_KEY).split('\n').filter(Boolean); } catch { /* none set */ }
  const dirty = statusPaths(execFileSync('/usr/bin/git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...INPUTS],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  return { here, mainCheckout, branch, mainTime, branches, ignored, dirty, ledger, allow, allowDirty, allowPending };
}

/** Prints the verdict; returns the exit code. */
export function report(v: SourceVerdict, out: (line: string) => void): number {
  for (const n of v.notes) out(`install source: note: ${n}`);
  for (const w of v.warnings) out(`install source: WARNING (overridden): ${w}`);
  for (const p of v.problems) out(`install source: REFUSED: ${p}`);
  if (v.ok) return 0;
  out(`install source: land the work on ${MAIN}, commit it and clear ${LEDGER_FILE}'s pending entries first, or run again with ${v.overrides.join(' ')} to build anyway.`);
  return 1;
}

/** The overrides as given on the command line or in the environment. */
export function overridesFrom(argv: readonly string[], env: NodeJS.ProcessEnv): { allow: boolean; allowDirty: boolean; allowPending: boolean } {
  return {
    allow: argv.includes(ALLOW_FLAG) || env.AC_ALLOW_UNMERGED === '1',
    allowDirty: argv.includes(ALLOW_DIRTY_FLAG) || env.AC_ALLOW_DIRTY === '1',
    allowPending: argv.includes(ALLOW_PENDING_FLAG) || env.AC_ALLOW_PENDING === '1',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { allow, allowDirty, allowPending } = overridesFrom(process.argv, process.env);
  const root = path.resolve(import.meta.dirname, '..');
  if (!process.argv.includes('--source-only')) requireInstallable(pkg, path.join('/Applications', APP_BUNDLE));
  process.exit(report(checkSource(readFacts(root, allow, allowDirty, allowPending)), (l) => process.stderr.write(`${l}\n`)));
}
