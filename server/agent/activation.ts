import { matchesTarget, type Activation, type UpdateTarget } from '../../shared/activation.ts';
import type { UpdateRun } from '../../electron/appUpdate.ts';

export interface UpdateCommand { command: string; output: string; at: number }

export function isUpdateLaunch(c: UpdateCommand) {
  const shell = c.command.replace(/^(?:\S*\/)?(?:ba|z)?sh -lc ['"]/, '');
  return /(?:^|[;&|\n])\s*(?:\w+=[^\s;]+\s+)*npm\s+run\s+update-app(?=$|[\s;&|'"])/.test(shell)
    && /^Updating Agent canvas in the background;/m.test(c.output);
}

export function updateLaunch(commands: UpdateCommand[]): Activation | undefined {
  const launches = commands.filter(isUpdateLaunch);
  if (!launches.length) return;
  const { output, at } = launches[0]!;
  const ids = [...output.matchAll(/^Agent canvas update id: ([\da-f-]{36})$/gim)];
  if (launches.length !== 1 || ids.length !== 1) return { id: '', at, phase: 'missing' };
  return { id: ids[0]![1]!, at, phase: 'starting' };
}

export function followActivation(prior: Activation, run: UpdateRun | null, alive: boolean,
  running: UpdateTarget | undefined, now: number): Activation {
  if (!prior.id || ['confirmed', 'put-off', 'cancelled', 'refused', 'failed', 'mismatch'].includes(prior.phase)) return prior;
  if (!run || run.id !== prior.id || run.at + 1000 <= prior.at) {
    if (prior.phase === 'starting' && now - prior.at < 30_000) return prior;
    return { ...prior, phase: 'missing' };
  }
  const target = prior.target ?? run.target;
  const next = { id: prior.id, at: run.at, ...(target && { target }) };
  if (target && run.target && !matchesTarget(target, run.target)) return { ...next, phase: 'mismatch' };
  if (run.phase === 'done') {
    if (!target || !running || !run.target) return { ...next, phase: 'missing' };
    return { ...next, phase: matchesTarget(target, running) ? 'confirmed' : 'mismatch' };
  }
  if (!alive && ['waiting', 'building', 'installing'].includes(run.phase)) return { ...next, phase: 'failed' };
  return { ...next, phase: run.phase };
}
