import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { newerRelease, validRelease, type AppRelease } from '../shared/releaseVersion.ts';

export function bundleRelease(bundle: string): AppRelease {
  const plist = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }));
  const version = plist.CFBundleShortVersionString;
  const build = String(plist.CFBundleVersion);
  // Published legacy bundles used the dotted marketing version as their build number.
  if (build === version && validRelease({ version })) return { version };
  const release = { version, releaseBuild: Number(build) };
  if (!/^\d+$/.test(build) || !validRelease(release)) throw new Error('Unrecognized app bundle version');
  return release;
}

export function requireInstallable(candidate: AppRelease, target: string): void {
  if (!validRelease(candidate) || !candidate.releaseBuild) throw new Error('Set a positive releaseBuild before installing');
  if (!existsSync(target)) return;
  const installed = bundleRelease(target);
  if (!newerRelease(candidate, installed)) {
    throw new Error(`Installed ${installed.version} (build ${installed.releaseBuild ?? 'legacy'}). Increase the release version and build number before installing.`);
  }
}
