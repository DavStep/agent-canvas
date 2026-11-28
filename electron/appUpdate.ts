// "Update ready": an installed Agent canvas is built from main in a checkout of this repo
// (npm run install-app / update-app, which refuse uncommitted or unmerged work). The build records
// a stamp of the build inputs committed on main and where the checkout is
// (scripts/build-electron.ts); the installed app stamps main again every minute, and once the two
// differ (new work is on main that the app does not have) the top bar offers the update. Pressing it runs
// scripts/update-app.sh, which builds, then waits for the app's busy sessions, installs the new
// copy and reopens it. Electron-free, so it is tested directly.
//
// The script says where it is in a small state file (UPDATE_STATE); this app reads it every
// second, whoever started the run (the button or `npm run update-app`). While it waits, the top
// bar names the busy sessions with Install now and Cancel; the app answers "ack" so the script
// knows it will quit by itself (an older app that never answers is asked to quit the old way),
// quits as soon as nothing is busy, at once on Install now, and on Cancel answers "cancel".
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { NO_UPDATE, type AppUpdateState, type UpdateBusy, type UpdatePhase } from '../shared/appUpdate.ts';

const exec = promisify(execFile);

/** What goes into the app: changing anything else (docs, tests, mockups) offers no update. */
export const BUILD_INPUTS = [
  'web', 'electron', 'server', 'shared', 'build', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'electron-builder.yml', 'scripts/build-electron.ts',
];
const NOT_INPUTS = [':(exclude,glob)**/*.test.*', ':(exclude,glob)**/fixtures/**'];

/** Tests and fixtures under the inputs: committing them offers no update. */
const NOT_INPUT = /(^|\/)[^/]*\.test\.[^/]*$|(^|\/)fixtures\//;

/**
 * A stamp of the build inputs as committed on main (HEAD when there is no main), so work in
 * progress on disk, staged or not, and commits on other branches change nothing: an update is
 * ready only once new work is on main. Null when `root` is not a git checkout.
 */
export async function sourceStamp(root: string): Promise<string | null> {
  for (const ref of ['main', 'HEAD']) {
    try {
      const { stdout } = await exec('/usr/bin/git', ['ls-tree', '-r', '-z', ref, '--', ...BUILD_INPUTS], {
        cwd: root, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
      });
      // Each entry is "<mode> <type> <object>\t<path>": the object id changes with the content.
      const entries = stdout.split('\0').filter((e) => e !== '' && !NOT_INPUT.test(e.slice(e.indexOf('\t') + 1))).sort();
      return createHash('sha256').update(entries.join('\n')).digest('hex');
    } catch {
      // No such ref (or not a checkout): try the next.
    }
  }
  return null;
}

/** Build inputs with uncommitted changes (tracked or untracked, tests left out), or [] when clean
    or when `root` is not a git checkout. */
export async function uncommittedInputs(root: string): Promise<string[]> {
  try {
    const { stdout } = await exec('/usr/bin/git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...BUILD_INPUTS, ...NOT_INPUTS], {
      cwd: root, timeout: 30_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    });
    return stdout.split('\0').filter((e) => e.length > 3).map((e) => e.slice(3));
  } catch {
    return [];
  }
}

/** What update-app.sh writes as it goes. The first three are a run in progress; the rest end one. */
export type RunPhase = UpdatePhase | 'put-off' | 'cancelled' | 'refused' | 'failed' | 'done';
export interface UpdateRun { phase: RunPhase; pid: number; at: number; note?: string }
const ACTIVE: readonly RunPhase[] = ['building', 'waiting', 'installing'];
const PHASES: readonly RunPhase[] = [...ACTIVE, 'put-off', 'cancelled', 'refused', 'failed', 'done'];

export function parseRun(text: string): UpdateRun | null {
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    if (!PHASES.includes(r.phase as RunPhase) || typeof r.pid !== 'number' || typeof r.at !== 'number') return null;
    return { phase: r.phase as RunPhase, pid: r.pid, at: r.at, ...(typeof r.note === 'string' && r.note !== '' ? { note: r.note } : {}) };
  } catch {
    return null;
  }
}

/** Whether a process still runs (a run whose script died is no run). */
export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Why an ended run stopped, in the top bar's words; null for one that finished. */
export function endNote(r: UpdateRun): { failed: boolean; note: string } | null {
  switch (r.phase) {
    case 'put-off': return { failed: true, note: r.note ?? 'Sessions were still busy, so the update was put off.' };
    case 'cancelled': return { failed: false, note: 'Update cancelled.' };
    case 'refused': return { failed: true, note: r.note ?? 'The update was refused: finished work is not on main yet.' };
    case 'failed': return { failed: true, note: r.note ?? 'The update did not finish.' };
    default: return null;
  }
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
  /** Build inputs with uncommitted changes (an update would wait for them). */
  uncommitted?(): Promise<string[]>;
  /** The state update-app.sh last wrote, or null. */
  run?(): Promise<UpdateRun | null>;
  alive?(pid: number): boolean;
  /** Answers the script: "ack" (this app quits by itself) or "cancel". */
  reply?(word: 'ack' | 'cancel'): void;
  /** The sessions a quit now would interrupt. */
  busy?(): UpdateBusy[];
  /** Quits the app for the install: `force` interrupts busy sessions (Install now). */
  quit?(force: boolean): void;
}

const CHECK_MS = 60_000;
const RUN_MS = 1_000;

export class UpdateWatch {
  private current: AppUpdateState = NO_UPDATE;
  private timer: NodeJS.Timeout | null = null;
  private runTimer: NodeJS.Timeout | null = null;
  private checking: Promise<void> | null = null;
  /** The run in progress, as last read. */
  private run: UpdateRun | null = null;
  /** Ended runs at or before this time are old news. */
  private seenEnd: number;
  /** The run this app answered "ack" to, and whether it has begun quitting for it. */
  private acked = 0;
  private quitting = false;

  constructor(private readonly deps: UpdateWatchDeps, private readonly checkMs = CHECK_MS, private readonly runMs = RUN_MS, now = Date.now()) {
    this.seenEnd = now;
  }

  get state(): AppUpdateState {
    return this.current;
  }

  /** Checks now and then every minute, and follows a running update every second; a copy that
      cannot update never checks. */
  start(): void {
    if (this.deps.built === null || this.timer !== null) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), this.checkMs);
    this.timer.unref?.();
    if (this.deps.run) {
      this.runTimer = setInterval(() => void this.follow(), this.runMs);
      this.runTimer.unref?.();
    }
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    if (this.runTimer !== null) clearInterval(this.runTimer);
    this.timer = null;
    this.runTimer = null;
  }

  check(): Promise<void> {
    if (this.deps.built === null) return Promise.resolve();
    this.checking ??= (async () => {
      try {
        const [now, held] = await Promise.all([this.deps.stamp(), this.deps.uncommitted?.() ?? Promise.resolve([])]);
        if (this.current.status === 'updating') return;
        const status = now !== null && now !== this.deps.built ? 'available' : 'current';
        const failed = status === 'available' && this.current.failed;
        this.set({
          status, failed,
          ...(status === 'available' && held.length > 0 ? { held } : {}),
          ...(status === 'available' && this.current.note ? { note: this.current.note } : {}),
        });
      } finally {
        this.checking = null;
      }
    })();
    return this.checking;
  }

  /** Reads where a running update is, and does this app's part: answer it, show what it waits
      for, and quit once nothing is busy. */
  async follow(): Promise<void> {
    const r = await this.deps.run?.() ?? null;
    const alive = this.deps.alive ?? processAlive;
    if (r !== null && ACTIVE.includes(r.phase) && alive(r.pid)) {
      this.run = r;
      if (r.phase !== 'waiting') {
        this.set({ status: 'updating', failed: false, phase: r.phase as UpdatePhase });
        return;
      }
      if (this.acked !== r.pid) { this.acked = r.pid; this.deps.reply?.('ack'); }
      const busy = this.deps.busy?.() ?? [];
      this.set({ status: 'updating', failed: false, phase: 'waiting', busy });
      if (busy.length === 0 && !this.quitting) { this.quitting = true; this.deps.quit?.(false); }
      return;
    }
    const was = this.run;
    this.run = null;
    this.quitting = false;
    if (r !== null && r.at > this.seenEnd && !ACTIVE.includes(r.phase)) {
      this.seenEnd = r.at;
      const end = endNote(r);
      if (end !== null) {
        this.set({ status: 'available', failed: end.failed, note: end.note });
        void this.check();
        return;
      }
    }
    // A run that vanished (its script killed) leaves the button as it was before.
    if (was !== null && this.current.status === 'updating') {
      this.set({ status: 'available', failed: true, note: 'The update stopped before it finished.' });
      void this.check();
    }
  }

  /** The button: builds, waits for busy sessions, installs and reopens. Refused unless an update is
      available and nothing uncommitted would be built. */
  update(): void {
    if (this.current.status !== 'available') throw new Error('No update is available');
    if (this.current.held?.length) throw new Error('Commit the changes in the checkout first');
    this.set({ status: 'updating', failed: false, phase: 'building' });
    let launched: UpdateLaunch;
    try {
      launched = this.deps.launch();
    } catch (err) {
      this.set({ status: 'available', failed: true });
      throw err;
    }
    // Ending while this app still runs means the script stopped (a failed build, a refusal,
    // sessions busy too long, Cancel) and the button comes back.
    launched.onExit(code => {
      if (this.current.status === 'updating') this.set({ status: 'available', failed: code !== 0, ...(this.current.note ? { note: this.current.note } : {}) });
      void this.check();
    });
  }

  /** Install now: quits at once, interrupting the sessions the update waits for. */
  installNow(): void {
    if (this.run?.phase !== 'waiting') throw new Error('No update is waiting');
    this.quitting = true;
    this.deps.quit?.(true);
  }

  /** Cancel: the update stops waiting, and nothing is installed. */
  cancel(): void {
    if (this.run?.phase !== 'waiting') throw new Error('No update is waiting');
    this.deps.reply?.('cancel');
  }

  private set(next: AppUpdateState): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    this.current = next;
    this.deps.publish(next);
  }
}
