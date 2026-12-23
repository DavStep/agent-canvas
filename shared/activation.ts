// A detached update has its own lifecycle after the assigning turn ends.
export interface UpdateTarget { version: string; build: number; revision: string; sha256: string }
export type ActivationPhase = 'starting' | 'building' | 'waiting' | 'installing' | 'confirmed'
  | 'put-off' | 'failed' | 'cancelled' | 'refused' | 'missing' | 'mismatch';
export interface Activation {
  id: string;
  phase: ActivationPhase;
  at: number;
  target?: UpdateTarget;
}

export function isTarget(value: unknown): value is UpdateTarget {
  const t = value as UpdateTarget;
  return !!t && typeof t.version === 'string' && /^\d+\.\d+\.\d+$/.test(t.version)
    && Number.isSafeInteger(t.build) && t.build > 0 && typeof t.revision === 'string' && /^[a-f0-9]{40}$/.test(t.revision)
    && typeof t.sha256 === 'string' && /^[a-f0-9]{64}$/.test(t.sha256);
}

export function matchesTarget(a: UpdateTarget, b: unknown) {
  return isTarget(b) && a.version === b.version && a.build === b.build && a.revision === b.revision && a.sha256 === b.sha256;
}

export const activationReasons = {
  starting: 'Waiting for the background updater to start.',
  building: 'The updater is building the app.',
  waiting: 'The app will quit and install automatically when busy sessions finish.',
  installing: 'Waiting for the installed app to reopen and verify its archive.',
  'put-off': 'Busy sessions outlasted the update window. Retry the update when they finish.',
  failed: 'The updater stopped. Check the update log and retry after resolving the failure.',
  cancelled: 'The update was cancelled. Start it again when ready.',
  refused: 'The checkout was refused. Resolve unfinished work on dev and retry.',
  missing: 'No matching activation proof. Recheck the running archive against the tested build in the installer chat.',
  mismatch: 'The running archive differs from the tested build. Review the revision and rebuild before retrying.',
};
