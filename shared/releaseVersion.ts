// Legacy releases have no build counter. Build 1 starts the new version series.
export interface AppRelease { version: string; releaseBuild?: number }

export function validRelease(value: AppRelease): boolean {
  return /^\d+\.\d+\.\d+$/.test(value.version) &&
    (value.releaseBuild === undefined || (Number.isSafeInteger(value.releaseBuild) && value.releaseBuild > 0));
}

export function newerRelease(candidate: AppRelease, installed: AppRelease): boolean {
  if (!validRelease(candidate) || !validRelease(installed)) return false;
  if (candidate.releaseBuild !== undefined && installed.releaseBuild === undefined) return true;
  if (installed.releaseBuild !== undefined &&
      (candidate.releaseBuild === undefined || candidate.releaseBuild <= installed.releaseBuild)) return false;
  const a = candidate.version.split('.').map(Number);
  const b = installed.version.split('.').map(Number);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i]! > b[i]!;
  }
  return false;
}
