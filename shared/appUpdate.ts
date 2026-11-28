// The top bar's "Update available": the installed app was built from a checkout of this repo, and
// that checkout has changed since (electron/appUpdate.ts). Pressing it rebuilds, installs and
// reopens the app (scripts/update-app.sh).

/** `current`: nothing to update (or not an installed build). `available`: the checkout changed.
    `updating`: the update is building; the app quits and reopens once it is ready. `failed`: the
    last update stopped before installing (a failed build, or sessions busy too long). */
export interface AppUpdateState {
  status: 'current' | 'available' | 'updating';
  failed: boolean;
}

export const NO_UPDATE: AppUpdateState = { status: 'current', failed: false };

export function isAppUpdateState(v: unknown): v is AppUpdateState {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return (s.status === 'current' || s.status === 'available' || s.status === 'updating') && typeof s.failed === 'boolean';
}
