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
}

export const NO_UPDATE: AppUpdateState = { status: 'current', failed: false };

export function isAppUpdateState(v: unknown): v is AppUpdateState {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return (s.status === 'current' || s.status === 'available' || s.status === 'updating') && typeof s.failed === 'boolean';
}
