// Hash the files the local build will read, including staged and untracked changes.
// The update detector separately hashes the committed tree on main.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUILD_PATHS } from '../shared/buildInputs.ts';

export function buildFingerprint(root: string): string {
  const files = execFileSync('/usr/bin/git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...BUILD_PATHS],
    { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const hash = createHash('sha256');
  for (const file of files.split('\0').filter(Boolean).sort()) {
    const abs = path.join(root, file);
    const info = lstatSync(abs, { throwIfNoEntry: false });
    if (!info) continue;
    if (!info.isFile() && !info.isSymbolicLink()) throw new Error(`Unexpected build input: ${file}`);
    const content = info.isSymbolicLink() ? readlinkSync(abs) : readFileSync(abs);
    hash.update(JSON.stringify([file, info.mode, createHash('sha256').update(content).digest('hex')]));
  }
  return hash.digest('hex');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(buildFingerprint(process.cwd()));
