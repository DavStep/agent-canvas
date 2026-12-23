import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isTarget } from '../shared/activation.ts';

const exec = promisify(execFile);
const contents = '/Applications/Agent canvas.app/Contents';

// Read the raw archive outside Electron's virtual asar filesystem. Confirm
// this process holds the same file, including across a bundle replacement.
export async function runningArchive(version: string, build: number, revision: string) {
  if (process.execPath !== contents + '/MacOS/Agent canvas') return;
  const archive = contents + '/Resources/app.asar';
  const stat = async () => (await exec('/usr/bin/stat', ['-f', '%i', archive])).stdout.trim();
  const inode = await stat();
  const handles = await exec('/usr/sbin/lsof', ['-nP', '-p', String(process.pid)], { timeout: 12000 });
  if (!handles.stdout.split('\n').some(line => line.endsWith(' ' + inode + ' ' + archive))) return;
  const { stdout } = await exec('/usr/bin/shasum', ['-a', '256', archive], { timeout: 12000 });
  const target = { version, build, revision, sha256: stdout.split(' ')[0] };
  if (isTarget(target) && await stat() === inode) return target;
}
