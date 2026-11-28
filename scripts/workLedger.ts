// WORK.txt: what agents left on branches, and whether it is finished. One file in the main
// checkout, shared by every worktree (git worktree list names the main checkout first), never
// committed (.gitignore): it is about this machine's branches. The install check
// (install-source.ts) reads it before every update, and an update refuses while anything is
// pending with outstanding or unverifiable work, or marked done but not on main yet. After an install, finished entries whose
// branch is all on main are cleared (`npm run work -- prune`, run by install-app.ts).
//
// One entry a line, `#` for comments:
//   <branch> | pending | <what was done; what is left>
//   <branch> | done    | <what it holds>
// Agents keep it with `npm run work` (scripts/work.ts) or by hand.
import fs from 'node:fs';
import path from 'node:path';

export const LEDGER_FILE = 'WORK.txt';
export type WorkStatus = 'pending' | 'done';

export interface WorkEntry { branch: string; status: WorkStatus; note: string }
export interface Ledger {
  entries: WorkEntry[];
  /** Lines that are neither an entry nor a comment: 1-based line number and the text. */
  unreadable: { line: number; text: string }[];
}

export const HEADER = `# Work left on branches, for the update to check (scripts/workLedger.ts; see AGENTS.md "Work ledger").
# One entry a line:  <branch> | pending | <what was done; what is left>
#                    <branch> | done    | <what it holds>
# An update checks pending branches for outstanding work and verifies done branches are on main. Keep it with
# \`npm run work -- <branch> pending|done "<note>"\`, \`npm run work -- remove <branch>\`, or by hand.
`;

const ENTRY = /^(\S+)\s*\|\s*(pending|done)\s*\|\s*(.*)$/i;

export function parseLedger(text: string): Ledger {
  const entries: WorkEntry[] = [];
  const unreadable: Ledger['unreadable'] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const m = ENTRY.exec(line);
    if (!m) { unreadable.push({ line: i + 1, text: line }); return; }
    entries.push({ branch: m[1]!, status: m[2]!.toLowerCase() as WorkStatus, note: m[3]!.trim() });
  });
  return { entries, unreadable };
}

const lineOf = (e: WorkEntry): string => `${e.branch} | ${e.status.padEnd(7)} | ${e.note.replace(/\s*\n\s*/g, ' ')}`;

/** The file with `entry` added, or put in place of that branch's entry (comments and other lines kept). */
export function upsert(text: string, entry: WorkEntry): string {
  const lines = (text.trim() === '' ? HEADER : text).replace(/\n*$/, '').split('\n');
  const at = lines.findIndex((l) => ENTRY.exec(l.trim())?.[1] === entry.branch);
  if (at >= 0) lines[at] = lineOf(entry);
  else lines.push(lineOf(entry));
  return `${lines.join('\n')}\n`;
}

/** The file without the entries `drop` picks. */
export function without(text: string, drop: (e: WorkEntry) => boolean): string {
  const kept = text.split('\n').filter((l) => {
    const m = ENTRY.exec(l.trim());
    return !m || !drop({ branch: m[1]!, status: m[2]!.toLowerCase() as WorkStatus, note: m[3]!.trim() });
  });
  return kept.join('\n');
}

export const ledgerPath = (mainCheckout: string): string => path.join(mainCheckout, LEDGER_FILE);

export function readLedger(mainCheckout: string): Ledger {
  try { return parseLedger(fs.readFileSync(ledgerPath(mainCheckout), 'utf8')); } catch { return { entries: [], unreadable: [] }; }
}
