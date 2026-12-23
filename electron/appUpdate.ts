// "Update ready": an installed Agent canvas is built from dev in a checkout of this repo
// (npm run install-app / update-app, which refuse uncommitted or unmerged work). The build records
// a stamp of the build inputs committed on dev and where the checkout is
// (scripts/build-electron.ts); the installed app stamps dev again every minute, and once the two
// differ (new work is on dev that the app does not have) the top bar offers the update. Pressing it runs
// scripts/update-app.sh, which builds, then waits for the app's busy sessions, installs the new
// copy and reopens it. Electron-free, so it is tested directly.
//
// The script says where it is in a small state file (UPDATE_STATE); this app reads it every
// second, whoever started the run (the button or `npm run update-app`). While it waits, the top
// bar names the busy sessions with Install now and Cancel; the app answers "ack" so the script
// knows it will quit by itself (an older app that never answers is asked to quit the old way),
// quits as soon as nothing is busy, at once on Install now, and on Cancel answers "cancel".
import { isTarget, type UpdateTarget } from '../shared/activation.ts';
import { INTEGRATION_REF } from '../shared/integrationBranch.ts';
import { BUILD_INPUTS, BUILD_PATHS, shippedInput } from '../shared/buildInputs.ts';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { changeKind, changeText, NO_UPDATE, releaseOf, type AppUpdateState, type UpdateBusy, type UpdateNotes, type UpdatePhase, type UpdateRelease } from '../shared/appUpdate.ts';

import { newerRelease, validRelease, type AppRelease } from '../shared/releaseVersion.ts';

const exec = promisify(execFile);

export { BUILD_INPUTS } from '../shared/buildInputs.ts';

/**
 * A stamp of the build inputs as committed on dev (HEAD when there is no dev), so work in
 * progress on disk, staged or not, and commits on other branches change nothing: an update is
 * ready only once new work is on dev. Null when `root` is not a git checkout.
 */
export async function sourceStamp(root: string): Promise<string | null> {
  for (const ref of [INTEGRATION_REF, 'HEAD']) {
    try {
      const { stdout } = await exec('/usr/bin/git', ['ls-tree', '-r', '-z', ref, '--', ...BUILD_INPUTS], {
        cwd: root, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
      });
      // Each entry is "<mode> <type> <object>\t<path>": the object id changes with the content.
      const entries = stdout.split('\0').filter((e) => e !== '' && shippedInput(e.slice(e.indexOf('\t') + 1))).sort();
      return createHash('sha256').update(entries.join('\n')).digest('hex');
    } catch {
      // No such ref (or not a checkout): try the next.
    }
  }
  return null;
}

/** Build inputs with uncommitted changes (tracked or untracked, tests left out). A failed read rejects. */
export async function uncommittedInputs(root: string): Promise<string[]> {
  try {
    const { stdout } = await exec('/usr/bin/git', ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...BUILD_PATHS], {
      cwd: root, timeout: 30_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    });
    return stdout.split('\0').filter((e) => e.length > 3).map((e) => e.slice(3));
  } catch {
    throw new Error('Git could not check the build inputs. Check access to the checkout and try again.');
  }
}

const gitIn = (root: string) => async (args: string[]): Promise<string> =>
  (await exec('/usr/bin/git', args, { cwd: root, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' } })).stdout;

// Read only the release the installed app can update to. Unlike UpdateWatch.check(),
// this never starts a queued installation. A failed read is distinct from a current build.
export async function checkoutRelease(root: string, installed: AppRelease, ref = INTEGRATION_REF): Promise<string | null> {
  const candidate: AppRelease = JSON.parse(await gitIn(root)(['show', ref + ':package.json']));
  if (!validRelease(candidate) || !validRelease(installed)) throw new Error('Could not verify the Agent canvas release.');
  return newerRelease(candidate, installed) ? candidate.version : null;
}

/** The most changes the changelog lists; the rest are counted. */
const MAX_CHANGES = 200;

/**
 * What the update brings, for the popover's changelog: the commits on dev since the one this app
 * was built from (`built`, or the tag of its version when the build did not record one) that touch
 * the build inputs, grouped by the "Release x.y.z" commits after them, newest release first. The
 * bump commits themselves are left out. `next` is dev's version when it is newer than this app's.
 */
export async function updateNotes(root: string, installed: string, built: string | null, releaseBuild?: number): Promise<UpdateNotes> {
  const git = gitIn(root);
  let target = INTEGRATION_REF;
  try { await git(['rev-parse', '--verify', '--quiet', INTEGRATION_REF + '^{commit}']); } catch { target = 'HEAD'; }
  let next: string | null = null;
  try {
    next = await checkoutRelease(root, { version: installed, releaseBuild }, target);
  } catch { /* no package.json on dev */ }
  let base: string | null = null;
  for (const ref of [built, `v${installed}`]) {
    if (!ref) continue;
    try { await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); base = ref; break; } catch { /* not here */ }
  }
  if (base === null) return { installed, next, releases: [] };
  const range = `${base}..${target}`;
  const [all, touching] = await Promise.all([
    git(['log', '--reverse', '--no-merges', '--format=%H%x1f%s', range]),
    git(['log', '--no-merges', '--format=%H', range, '--', ...BUILD_PATHS]),
  ]).catch(() => ['', '']);
  const inApp = new Set(touching.split('\n').filter(Boolean));
  const releases: UpdateRelease[] = [];
  let pending: UpdateRelease['changes'] = [];
  let count = 0;
  for (const line of all.split('\n')) {
    const [sha, subject] = line.split('\x1f');
    if (!sha || subject === undefined) continue;
    const version = releaseOf(subject);
    if (version !== null) {
      if (pending.length > 0) releases.push({ version, changes: pending });
      pending = [];
      continue;
    }
    if (!inApp.has(sha) || count >= MAX_CHANGES) continue;
    count++;
    pending.push({ sha: sha.slice(0, 12), text: changeText(subject), kind: changeKind(subject) });
  }
  if (pending.length > 0) releases.push({ version: null, changes: pending });
  return { installed, next, releases: releases.reverse().map(r => ({ ...r, changes: [...r.changes].reverse() })) };
}

/** The checkout and its worktrees (git worktree list), the checkout first; [root] when git cannot tell. */
export async function appRoots(root: string): Promise<string[]> {
  try {
    const out = await gitIn(root)(['worktree', 'list', '--porcelain']);
    const paths = out.split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice('worktree '.length));
    return [root, ...paths.filter(p => p !== root)];
  } catch {
    return [root];
  }
}

/** What update-app.sh writes as it goes. The first three are a run in progress; the rest end one. */
export type RunPhase = UpdatePhase | 'put-off' | 'cancelled' | 'refused' | 'failed' | 'done';
export interface UpdateRun { id?: string; target?: UpdateTarget; phase: RunPhase; pid: number; at: number; note?: string }
const ACTIVE: readonly RunPhase[] = ['building', 'waiting', 'installing'];
const PHASES: readonly RunPhase[] = [...ACTIVE, 'put-off', 'cancelled', 'refused', 'failed', 'done'];

export function parseRun(text: string): UpdateRun | null {
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    if (!PHASES.includes(r.phase as RunPhase) || typeof r.pid !== 'number' || typeof r.at !== 'number') return null;
    return { phase: r.phase as RunPhase, pid: r.pid, at: r.at,
      ...(typeof r.id === 'string' && /^[a-f0-9-]{36}$/i.test(r.id) && { id: r.id }),
      ...(isTarget(r.target) && { target: r.target }), ...(typeof r.note === 'string' && r.note !== '' ? { note: r.note } : {}) };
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
    case 'refused': return { failed: true, note: r.note ?? 'The update was refused: finished work is not on dev yet.' };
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
  /** Starts the standard guarded update script. */
  launch(): UpdateLaunch;
  publish(s: AppUpdateState): void;
  /** Build inputs with uncommitted changes (an update would wait for them). */
  uncommitted?(): Promise<string[]>;
  /** The state update-app.sh last wrote, or null. */
  run?(): Promise<UpdateRun | null>;
  alive?(pid: number): boolean;
  observed?(run: UpdateRun | null, live: boolean): void;
  /** Answers the script: "ack" (this app quits by itself) or "cancel". */
  reply?(word: 'ack' | 'cancel'): void;
  /** The sessions a quit now would interrupt. */
  busy?(): UpdateBusy[];
  /** Quits the app for the install: `force` interrupts busy sessions (Install now). */
  quit?(force: boolean): void;
  /** What the update brings (updateNotes), read again whenever dev moves. */
  notes?(): Promise<UpdateNotes | null>;
  /** The checkout and its worktrees (appRoots). */
  roots?(): Promise<string[]>;
  /** How many sessions are working in those folders now. */
  working?(roots: string[]): number;
}

const CHECK_MS = 60_000;
const RUN_MS = 1_000;
/** How often a queued update looks again for what holds it. */
const QUEUED_MS = 10_000;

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
  /** The changelog, and the stamp it was read at. */
  private notes: UpdateNotes | null = null;
  private notesAt: string | null = null;
  private roots: string[] = [];
  /** "Update when they finish": waiting for nothing to hold the update. */
  private queued = false;
  private queueTimer: NodeJS.Timeout | null = null;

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
    this.unqueue();
  }

  check(): Promise<void> {
    if (this.deps.built === null) return Promise.resolve();
    this.checking ??= (async () => {
      try {
        let checkError: string | undefined;
        const [now, held, roots] = await Promise.all([
          this.deps.stamp(), this.deps.uncommitted?.().catch((err: unknown) => {
            checkError = err instanceof Error ? err.message : 'Could not check the build inputs.';
            return this.current.held ?? [];
          }) ?? Promise.resolve([]), this.deps.roots?.() ?? Promise.resolve([]),
        ]);
        if (now === null && this.current.status === 'available') {
          this.set({ ...this.current, checkError: checkError ?? 'Could not read the release checkout. Check its location and try again.' });
          return;
        }
        this.roots = roots;
        const changed = now !== null && now !== this.deps.built;
        if (changed && now !== this.notesAt) {
          this.notes = await this.deps.notes?.().catch(() => null) ?? null;
          this.notesAt = this.notes ? now : null;
        }
        const status = changed && (!this.deps.notes || this.notes?.next) ? 'available' : 'current';
        if (this.current.status === 'updating') return;
        if (status === 'current') this.unqueue();
        const failed = status === 'available' && this.current.failed;
        this.set({
          status, failed, ...(status === 'available' && checkError && { checkError }),
          ...(status === 'available' && held.length > 0 ? { held } : {}),
          ...(status === 'available' && this.current.note ? { note: this.current.note } : {}),
        });
        // Queued, and nothing holds it any more: the update starts by itself.
        if (this.queued && status === 'available' && !checkError && held.length === 0 && (this.deps.working?.(roots) ?? 0) === 0) {
          // Another guarded installer may already be building or waiting between polls.
          if (this.deps.run) await this.follow();
          if (this.queued && this.state.status === 'available') this.update();
        }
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
    const live = r !== null && ACTIVE.includes(r.phase) && alive(r.pid);
    this.deps.observed?.(r, live);
    if (r && live) {
      this.unqueue();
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

  /** Build from the guarded main checkout, then wait for busy sessions before installing. */
  update(): void {
    if (this.current.status !== 'available') throw new Error('No update is available');
    if (this.current.checkError) throw new Error(this.current.checkError);
    if (this.current.held?.length) throw new Error('Resolve the uncommitted build inputs first');
    this.unqueue();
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

  /** "Update when they finish": starts the update by itself once no uncommitted build input and no
      session working on the app holds it. */
  queue(): void {
    if (this.current.status !== 'available') throw new Error('No update is available');
    if (this.queued) return;
    this.queued = true;
    this.queueTimer = setInterval(() => void this.check(), QUEUED_MS);
    this.queueTimer.unref?.();
    this.set({ ...this.current });
    void this.check();
  }

  /** Cancel a queued update: the popover offers it again. */
  unqueue(): void {
    if (this.queueTimer !== null) clearInterval(this.queueTimer);
    this.queueTimer = null;
    if (!this.queued) return;
    this.queued = false;
    if (this.current.status !== 'current') this.set({ ...this.current });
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

  private set(state: AppUpdateState): void {
    // What the update brings, and where the app's sessions work, go with every state but current.
    const { notes: _n, roots: _r, queued: _q, ...rest } = state;
    const next: AppUpdateState = rest.status === 'current' ? rest : {
      ...rest,
      ...(this.notes ? { notes: this.notes } : {}),
      ...(this.roots.length > 0 ? { roots: this.roots } : {}),
      ...(this.queued && rest.status === 'available' ? { queued: true } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    this.current = next;
    this.deps.publish(next);
  }
}
