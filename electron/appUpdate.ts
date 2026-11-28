// "Update available": an installed Agent canvas is built from a checkout of this repo
// (npm run install-app / update-app). The build records a stamp of the checkout's build inputs and
// where the checkout is (scripts/build-electron.ts); the installed app stamps the checkout again
// every minute, and once the two differ the top bar offers the update. Pressing it runs
// scripts/update-app.sh, which builds, quits the app (busy sessions finish first), installs the
// new copy and reopens it. Electron-free, so it is tested directly.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { NO_UPDATE, type AppUpdateState } from '../shared/appUpdate.ts';

const exec = promisify(execFile);

/** What goes into the app: changing anything else (docs, tests, mockups) offers no update. */
export const BUILD_INPUTS = [
  'web', 'electron', 'server', 'shared', 'build', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'electron-builder.yml', 'scripts/build-electron.ts',
];
const NOT_INPUTS = [':(exclude,glob)**/*.test.*', ':(exclude,glob)**/fixtures/**'];

type Seen = { mtimeMs: number; size: number; hash: string };

/**
 * A stamp of the checkout's build inputs as they are on disk (tracked and untracked files, not
 * ignored ones), so a commit or `git add` alone changes nothing. Null when `root` is not a git
 * checkout. `cache` keeps each file's hash by mtime and size, so a repeat stamp reads only the
 * files that changed.
 */
export async function sourceStamp(root: string, cache: Map<string, Seen> = new Map()): Promise<string | null> {
  let listed: string;
  try {
    ({ stdout: listed } = await exec('/usr/bin/git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...BUILD_INPUTS, ...NOT_INPUTS], {
      cwd: root, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    }));
  } catch {
    return null;
  }
  const files = [...new Set(listed.split('\0').filter(f => f !== ''))].sort();
  const all = createHash('sha256');
  for (const file of files) {
    const full = path.join(root, file);
    const st = await fs.stat(full).catch(() => null);
    // A tracked file deleted on disk (ls-files still lists it) counts as gone.
    if (!st?.isFile()) continue;
    let seen = cache.get(file);
    if (!seen || seen.mtimeMs !== st.mtimeMs || seen.size !== st.size) {
      const data = await fs.readFile(full).catch(() => null);
      if (data === null) continue;
      seen = { mtimeMs: st.mtimeMs, size: st.size, hash: createHash('sha256').update(data).digest('hex') };
      cache.set(file, seen);
    }
    all.update(`${file}\0${seen.hash}\n`);
  }
  return all.digest('hex');
}

export interface UpdateLaunch {
  /** Called once, with the script's exit code, if it ends while the app still runs. */
  onExit(cb: (code: number) => void): void;
}

export interface UpdateWatchDeps {
  /** The stamp this copy was built from; null for a build that cannot update (dev, the demo). */
  built: string | null;
  /** The checkout's stamp now; null when it cannot be read. */
  stamp(): Promise<string | null>;
  /** Starts scripts/update-app.sh. */
  launch(): UpdateLaunch;
  publish(s: AppUpdateState): void;
}

const CHECK_MS = 60_000;

export class UpdateWatch {
  private current: AppUpdateState = NO_UPDATE;
  private timer: NodeJS.Timeout | null = null;
  private checking: Promise<void> | null = null;

  constructor(private readonly deps: UpdateWatchDeps, private readonly checkMs = CHECK_MS) {}

  get state(): AppUpdateState {
    return this.current;
  }

  /** Checks now and then every minute; a copy that cannot update never checks. */
  start(): void {
    if (this.deps.built === null || this.timer !== null) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), this.checkMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  check(): Promise<void> {
    if (this.deps.built === null) return Promise.resolve();
    this.checking ??= (async () => {
      try {
        const now = await this.deps.stamp();
        if (this.current.status === 'updating') return;
        const status = now !== null && now !== this.deps.built ? 'available' : 'current';
        this.set({ status, failed: status === 'available' && this.current.failed });
      } finally {
        this.checking = null;
      }
    })();
    return this.checking;
  }

  /** The button: builds, quits, installs and reopens. Refused unless an update is available. */
  update(): void {
    if (this.current.status !== 'available') throw new Error('No update is available');
    this.set({ status: 'updating', failed: false });
    let launched: UpdateLaunch;
    try {
      launched = this.deps.launch();
    } catch (err) {
      this.set({ status: 'available', failed: true });
      throw err;
    }
    // The script quits this app once it has built; ending first means it stopped (a failed build,
    // sessions busy too long) and the button comes back.
    launched.onExit(code => {
      this.set({ status: 'available', failed: code !== 0 });
      void this.check();
    });
  }

  private set(next: AppUpdateState): void {
    if (next.status === this.current.status && next.failed === this.current.failed) return;
    this.current = next;
    this.deps.publish(next);
  }
}
