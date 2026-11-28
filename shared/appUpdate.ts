// The top bar's "Update ready": the installed app was built from main in a checkout of this repo,
// and main has new commits since (electron/appUpdate.ts); uncommitted work does not count.
// Pressing it rebuilds, installs and reopens the app (scripts/update-app.sh).

/** Where a running update is (scripts/update-app.sh): building the new copy, waiting for busy
    sessions to finish before the app quits, or installing it. */
export type UpdatePhase = 'building' | 'waiting' | 'installing';

/** A session an update waits for, by its card's title. */
export interface UpdateBusy {
  title: string;
  reason: 'turn' | 'approval' | 'question';
}

/** `current`: nothing to update (or not an installed build). `available` (shown as "Update
    ready"): main has build inputs the app lacks.
    `updating`: an update runs (`phase`); while it waits it names the sessions it waits for
    (`busy`), and the app quits itself once they are idle, or at once on Install now. `failed`: the
    last update stopped before installing (`note` says why: a failed build, sessions busy too long,
    a refusal). `held`: build inputs with uncommitted changes, so an update would build work in
    progress; it waits until they are committed. */
export interface AppUpdateState {
  status: 'current' | 'available' | 'updating';
  failed: boolean;
  phase?: UpdatePhase;
  busy?: UpdateBusy[];
  held?: string[];
  note?: string;
  /** What the update brings (main's commits the app lacks), for the popover's changelog. */
  notes?: UpdateNotes;
  /** The checkout the app is built from and its worktrees: sessions working in one of them are
      working on the app. */
  roots?: string[];
  /** "Update when they finish": the update starts by itself once nothing holds it (no
      uncommitted build inputs, no session working on the app). */
  queued?: boolean;
}

/** One change the update brings: a commit subject, as a line a person reads. */
export interface UpdateChange { sha: string; text: string; kind: 'feature' | 'fix' }
/** The changes one release brought, newest release first; `version` null: on main, not released yet. */
export interface UpdateRelease { version: string | null; changes: UpdateChange[] }
/** `installed`: this app's version. `next`: main's version when it is newer, else null (the
    update brings unreleased work under the same number). */
export interface UpdateNotes { installed: string; next: string | null; releases: UpdateRelease[] }

/** Whether a session's folder is the app's checkout or one of its worktrees (or inside one). */
export function inRoots(cwd: string, roots: readonly string[]): boolean {
  return roots.some(r => cwd === r || cwd.startsWith(r.endsWith('/') ? r : `${r}/`));
}

/** A commit subject as a changelog line: no "feat:" / "fix(x):" prefix, first letter capital. */
export function changeText(subject: string): UpdateChange['text'] {
  const text = subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A fix reads as one ("Fix …", "fix: …", "… no longer …"); anything else is a feature or change. */
export function changeKind(subject: string): UpdateChange['kind'] {
  return /^(fix|bugfix|hotfix)(\(|:|!|\b)|^(repair|stop|prevent|correct|restore|resolve)\b|\bno longer\b|\bfix(es|ed)?\b/i.test(subject) ? 'fix' : 'feature';
}

/** "Release 0.2.12" (or "Release v0.2.12"): a version bump, which the changelog groups by. */
export function releaseOf(subject: string): string | null {
  return /^release\s+v?(\d+\.\d+\.\d+)\b/i.exec(subject.trim())?.[1] ?? null;
}

/** Whether semver `a` is newer than `b` (x.y.z only). */
export function newerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

export const NO_UPDATE: AppUpdateState = { status: 'current', failed: false };

export function isAppUpdateState(v: unknown): v is AppUpdateState {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return (s.status === 'current' || s.status === 'available' || s.status === 'updating') && typeof s.failed === 'boolean';
}
