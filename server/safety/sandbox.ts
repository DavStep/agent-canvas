// Running a Strict session's command inside the macOS sandbox (sandbox-exec with profile.ts).
// Fails closed: when sandbox-exec is missing, or does not start with the profile, nothing is
// run and the caller gets a SandboxUnavailable saying why. sandbox-exec applies the profile and
// only then executes the command, so there is no path on which the command runs without it.
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { strictProfile } from './profile.ts';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

/** Strict could not sandbox a command, so the command was not run. */
export class SandboxUnavailable extends Error {
  constructor(why: string) {
    super(`Strict could not start the macOS sandbox, so the command was not run: ${why}`);
    this.name = 'SandboxUnavailable';
  }
}

export interface PreparedSandbox {
  /** The sandbox-exec binary. */
  exec: string;
  profile: string;
  /** The session's own temp folder (TMPDIR). */
  tmp: string;
  /** What the command's environment gains: its temp folder, also for zsh's here-documents. */
  env: Record<string, string>;
}

export interface SandboxOptions {
  /** The session's folder. */
  cwd: string;
  /** Names the session's temp folder (its id): two sessions never share one. */
  key: string;
  home?: string;
  /** Where session temp folders are made (the system temp folder by default). */
  tmpRoot?: string;
  exec?: string;
  platform?: NodeJS.Platform;
  /** Runs `exec args` and answers with its exit code (tests stand in for it). */
  run?: (exec: string, args: string[]) => Promise<number>;
}

const defaultRun = (exec: string, args: string[]): Promise<number> => new Promise((resolve, reject) => {
  const child = nodeSpawn(exec, args, { stdio: 'ignore' });
  child.once('error', reject);
  child.once('close', (code) => resolve(code ?? 1));
});

/** A worktree's git folders: `.git` there is a file naming a folder inside the repository it was
    made from, and a commit writes to both that folder and the repository's own. */
export async function gitFolders(cwd: string): Promise<{ writable: string[]; guarded: string[] }> {
  const guarded = [path.join(cwd, '.git', 'hooks'), path.join(cwd, '.git', 'config')];
  try {
    const text = await fs.readFile(path.join(cwd, '.git'), 'utf8');
    const m = /^gitdir:\s*(.+)\s*$/m.exec(text);
    if (!m) return { writable: [], guarded };
    const gitDir = await fs.realpath(path.resolve(cwd, m[1]!));
    let common = gitDir;
    try {
      common = await fs.realpath(path.resolve(gitDir, (await fs.readFile(path.join(gitDir, 'commondir'), 'utf8')).trim()));
    } catch {
      // no commondir: a submodule, whose git folder stands alone
    }
    const dirs = [...new Set([gitDir, common])];
    return { writable: dirs, guarded: [...guarded, ...dirs.flatMap((d) => [path.join(d, 'hooks'), path.join(d, 'config')])] };
  } catch {
    // `.git` is a folder (an ordinary checkout), or there is none
    return { writable: [], guarded };
  }
}

/** The profile and temp folder for one session's commands; checks first that the sandbox really
    starts with that profile. Throws SandboxUnavailable, never falls back. */
export async function prepareSandbox(o: SandboxOptions): Promise<PreparedSandbox> {
  const platform = o.platform ?? process.platform;
  if (platform !== 'darwin') throw new SandboxUnavailable(`it needs macOS (this is ${platform})`);
  const exec = o.exec ?? SANDBOX_EXEC;
  try {
    await fs.access(exec, fs.constants.X_OK);
  } catch {
    throw new SandboxUnavailable(`${exec} is missing`);
  }
  let profile: string;
  let tmp: string;
  try {
    const cwd = await fs.realpath(o.cwd);
    const home = await fs.realpath(o.home ?? os.homedir());
    const root = path.join(await fs.realpath(o.tmpRoot ?? os.tmpdir()), 'agent-canvas-strict');
    tmp = path.join(root, createHash('sha256').update(o.key).digest('hex').slice(0, 16));
    await fs.mkdir(tmp, { recursive: true, mode: 0o700 });
    const git = await gitFolders(cwd);
    profile = strictProfile({ cwd, home, tmp, writable: git.writable, guarded: git.guarded });
  } catch (err) {
    throw new SandboxUnavailable(err instanceof Error ? err.message : String(err));
  }
  let code: number;
  try {
    code = await (o.run ?? defaultRun)(exec, ['-p', profile, '/usr/bin/true']);
  } catch (err) {
    throw new SandboxUnavailable(`${exec} did not start (${err instanceof Error ? err.message : String(err)})`);
  }
  if (code !== 0) throw new SandboxUnavailable(`${exec} refused the profile (exit ${code})`);
  return { exec, profile, tmp, env: { TMPDIR: `${tmp}/`, TMPPREFIX: `${tmp}/zsh` } };
}

/** The command line as sandbox-exec runs it. */
export function sandboxed(s: PreparedSandbox, command: string, args: string[]): { command: string; args: string[] } {
  return { command: s.exec, args: ['-p', s.profile, command, ...args] };
}
