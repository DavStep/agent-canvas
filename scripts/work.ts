// `npm run work`: keeps WORK.txt in the main checkout (scripts/workLedger.ts), from any worktree.
//   npm run work                                   lists it, with what the update would say
//   npm run work -- <branch> pending "<note>"      work on <branch> is not finished (or not on main yet)
//   npm run work -- <branch> done "<note>"         finished; the update checks it is on main
//   npm run work -- remove <branch>                drops the entry
//   npm run work -- prune                          drops done entries whose branch is all on main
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

/** Commits on `branch` that main lacks; 0 when the branch is gone (its work is wherever it went). */
function ahead(branch: string): number {
  try { return Number(git('rev-list', '--count', `main..refs/heads/${branch}`)); } catch { return 0; }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === undefined) {
  const { branches, ledger: { entries, unreadable } } = readFacts(mainCheckout, false);
  if (entries.length === 0 && unreadable.length === 0) console.log(`${file}: nothing recorded.`);
  for (const e of entries) {
    const branch = branches.find(b => b.name === e.branch);
    const n = branch?.ahead ?? 0;
    const where = n > 0 ? `${n} commit${n === 1 ? '' : 's'} not in main` : 'no outstanding commits';
    const blocks = ledgerBlocks(e.status, branch);
    console.log(`${blocks ? 'BLOCKS UPDATE' : 'ok           '}  ${e.branch} | ${e.status} | ${e.note}  (${where})`);
  }
  for (const u of unreadable) console.log(`BLOCKS UPDATE  line ${u.line} is not "<branch> | pending|done | <note>": ${u.text}`);
} else if (cmd === 'remove') {
  const branch = rest[0];
  if (!branch) throw new Error('usage: npm run work -- remove <branch>');
  write(without(read(), (e) => e.branch === branch));
} else if (cmd === 'prune') {
  const before = parseLedger(read()).entries.length;
  write(without(read(), (e) => e.status === 'done' && ahead(e.branch) === 0));
  const gone = before - parseLedger(read()).entries.length;
  if (gone > 0) console.log(`WORK.txt: cleared ${gone} finished ${gone === 1 ? 'entry' : 'entries'} now on main.`);
} else {
  const [status, ...note] = rest;
  if (status !== 'pending' && status !== 'done') throw new Error('usage: npm run work -- <branch> pending|done "<what was done; what is left>"');
  write(upsert(read(), { branch: cmd, status: status as WorkStatus, note: note.join(' ').trim() || '(no note)' }));
  console.log(`WORK.txt: ${cmd} | ${status}`);
}
