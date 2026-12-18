// `npm run work`: keeps WORK.txt in the main checkout (scripts/workLedger.ts), from any worktree.
//   npm run work                                   lists it, with what the update would say
//   npm run work -- <branch> pending "<note>"      work on <branch> is not finished (or not on dev yet)
//   npm run work -- <branch> done "<note>"         finished; the update checks it is on dev, and
//                                                  its worktree and branch go once they are (tidy)
//   npm run work -- remove <branch>                drops the entry
//   npm run work -- prune                          drops done entries whose branch is all on dev,
//                                                  with their worktrees and branches (tidy)
import { INTEGRATION_REF } from '../shared/integrationBranch.ts';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ledgerBlocks, readFacts } from './install-source.ts';
import { ledgerPath, parseLedger, upsert, without, type WorkStatus } from './workLedger.ts';

const git = (...args: string[]): string =>
  execFileSync('/usr/bin/git', args, { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const mainCheckout = /^worktree (.+)$/m.exec(git('worktree', 'list', '--porcelain'))?.[1] ?? git('rev-parse', '--show-toplevel');
const file = ledgerPath(mainCheckout);
const read = (): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const write = (text: string): void => fs.writeFileSync(file, text);

/** Commits on `branch` that dev lacks; 0 when the branch is gone (its work is wherever it went). */
function ahead(branch: string): number {
  const ref = `refs/heads/${branch}`;
  if (!git('branch', '--list', '--', branch)) return 0;
  return Number(git('rev-list', '--count', `${INTEGRATION_REF}..${ref}`));
}

interface Worktree { path: string; branch: string | null; locked: boolean }

/** The repository's worktrees, the main checkout first. */
function worktrees(): Worktree[] {
  return git('worktree', 'list', '--porcelain').split(/\n\n+/).filter(Boolean).map((block) => ({
    path: /^worktree (.+)$/m.exec(block)?.[1] ?? '',
    branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null,
    locked: /^locked\b/m.test(block),
  }));
}

/**
 * Removes the worktrees of finished branches, then the branches: only ones marked done, all on
 * dev, not locked, and not the folder this runs in. `git worktree remove` refuses a worktree with
 * uncommitted or untracked files and `git branch -d` an unmerged branch, so nothing unsaved goes.
 * A pending branch is never touched: a fresh worktree with no commits yet is also "all on dev".
 */
function tidy(done: ReadonlySet<string>): void {
  const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
  const here = real(path.resolve(import.meta.dirname, '..'));
  const firstLine = (e: unknown): string => String((e as { stderr?: string }).stderr ?? e).trim().split('\n')[0] ?? '';
  for (const wt of worktrees().slice(1)) {
    if (wt.branch === null || !done.has(wt.branch) || wt.locked || ahead(wt.branch) > 0) continue;
    if (real(wt.path) === here) { console.log(`Finished worktree ${wt.path}: remove it from the main checkout (git worktree remove ${wt.path}).`); continue; }
    try { git('worktree', 'remove', wt.path); console.log(`Removed worktree ${wt.path} (${wt.branch} is on dev).`); }
    catch (e) { console.log(`Kept worktree ${wt.path}: ${firstLine(e)}`); continue; }
    try { git('branch', '-d', wt.branch); } catch (e) { console.log(`Kept branch ${wt.branch}: ${firstLine(e)}`); }
  }
  try { git('worktree', 'prune'); } catch { /* a stale entry stays listed; nothing else depends on it */ }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === undefined) {
  const { branches, ledger: { entries, unreadable } } = readFacts(mainCheckout, false);
  if (entries.length === 0 && unreadable.length === 0) console.log(`${file}: nothing recorded.`);
  for (const e of entries) {
    const branch = branches.find(b => b.name === e.branch);
    const n = branch?.ahead ?? 0;
    const where = n > 0 ? `${n} commit${n === 1 ? '' : 's'} not in dev` : 'no outstanding commits';
    const blocks = ledgerBlocks(e.status, branch);
    console.log(`${blocks ? 'BLOCKS UPDATE' : 'ok           '}  ${e.branch} | ${e.status} | ${e.note}  (${where})`);
  }
  for (const u of unreadable) console.log(`BLOCKS UPDATE  line ${u.line} is not "<branch> | pending|done | <note>": ${u.text}`);
} else if (cmd === 'remove') {
  const branch = rest[0];
  if (!branch) throw new Error('usage: npm run work -- remove <branch>');
  write(without(read(), (e) => e.branch === branch));
} else if (cmd === 'prune') {
  tidy(new Set(parseLedger(read()).entries.filter(e => e.status === 'done').map(e => e.branch)));
  const before = parseLedger(read()).entries.length;
  write(without(read(), (e) => e.status === 'done' && ahead(e.branch) === 0));
  const gone = before - parseLedger(read()).entries.length;
  if (gone > 0) console.log(`WORK.txt: cleared ${gone} finished ${gone === 1 ? 'entry' : 'entries'} now on dev.`);
} else {
  const [status, ...note] = rest;
  if (status !== 'pending' && status !== 'done') throw new Error('usage: npm run work -- <branch> pending|done "<what was done; what is left>"');
  write(upsert(read(), { branch: cmd, status: status as WorkStatus, note: note.join(' ').trim() || '(no note)' }));
  console.log(`WORK.txt: ${cmd} | ${status}`);
  if (status === 'done') tidy(new Set([cmd]));
}
