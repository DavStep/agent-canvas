import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isTarget, matchesTarget, type Activation, type UpdateTarget } from '../../shared/activation.ts';
import { isUpdateLaunch, updateLaunch, type UpdateCommand } from '../agent/activation.ts';

async function record(file: string) {
  try {
    const stat = await lstat(file);
    if (stat.isFile() && stat.size <= 16384) return JSON.parse(await readFile(file, 'utf8'));
  } catch { /* missing or incomplete evidence */ }
}

// Pre-ID installers started an independent post-quit verifier. Bind the
// receipt to its pre-quit handshake and exact package in this marked turn.
// The verifier can finish after the assignment and before a later upgrade.
export async function historicalActivation(commands: UpdateCommand[], dir: string | undefined, end: number): Promise<Activation | undefined> {
  const launch = updateLaunch(commands);
  if (!launch || launch.id || !dir) return launch;
  const launches = commands.filter(isUpdateLaunch);
  if (launches.length !== 1 || launches[0]!.output.includes('Agent canvas update id:')) return launch;
  const minutes = Number(/\bUPDATE_WAIT_MIN=(\d+)\b/.exec(launches[0]!.command)?.[1] ?? 30);
  const building = launches[0]!.output.split('\n').flatMap(line => {
    try {
      const r = JSON.parse(line);
      return r?.phase === 'building' && Number.isSafeInteger(r.pid) && r.pid > 0 &&
        r.at >= launch.at - 1000 && r.at <= end ? [r.pid as number] : [];
    } catch { return []; }
  });
  if (building.length !== 1) return launch;
  const outputs = commands.filter(c => c.at >= launch.at).map(c => c.output);
  const targets = new Map<string, UpdateTarget>();
  const pids = new Set<number>();
  const verifiers = new Set<number>();
  for (const output of outputs) {
    for (const line of output.split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        // target.json may have no trailing newline before the next command.
        const row = JSON.parse(line.slice(0, line.indexOf('}') + 1));
        if (isTarget(row)) {
          const { version, build, revision, sha256 } = row;
          const target = { version, build, revision, sha256 };
          targets.set(JSON.stringify(target), target);
        }
        if (row.phase === 'waiting' && Number.isInteger(row.pid) && row.at >= launch.at - 1000 && row.at <= end) pids.add(row.pid);
      } catch { /* ordinary tool output */ }
    }
    const pair = /"verifier":\s*(\d+),\s*"updater":\s*(\d+),\s*"status":\s*"skip"/.exec(output);
    if (pair && Number(pair[1]) > 0 && pids.has(Number(pair[2]))) verifiers.add(Number(pair[1]));
  }
  if (targets.size !== 1 || pids.size !== 1 || !pids.has(building[0]!) || verifiers.size !== 1) return launch;
  const target = [...targets.values()][0]!;
  const folders = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter(f => f.isDirectory() && !f.name.startsWith('.'));
  if (folders.length > 128) return launch;
  const matches: Activation[] = [];
  for (const folder of [dir, ...folders.map(f => path.join(dir, f.name))]) {
    const result = await record(path.join(folder, 'activation.json'));
    if (!result || !pids.has(result.updater) || !verifiers.has(result.verifier)) continue;
    const at = Date.parse(result.at);
    if (result.status !== 'pass' || !Number.isFinite(at) || at < end - 1000 || at > Date.now() || at > launch.at + minutes * 60_000 + 120_000 ||
      !Number.isSafeInteger(result.current?.openInode) || !(result.current.openInode > 0) || !Number.isSafeInteger(result.current.pid) || result.current.pid <= 0 ||
      !matchesTarget(target, result.current) || !matchesTarget(target, await record(path.join(folder, 'target.json')))) return launch;
    matches.push({ id: 'legacy-' + result.updater + '-' + result.verifier, at, phase: 'confirmed', target });
  }
  return matches.length === 1 ? matches[0] : launch;
}
