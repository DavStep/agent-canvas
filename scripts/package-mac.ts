import { build, Platform, Arch } from 'electron-builder';
import manifest from '../package.json' with { type: 'json' };
import type { AppRelease } from '../shared/releaseVersion.ts';

const pkg: AppRelease = manifest;
// CFBundleShortVersionString remains the display version. Every install gets a higher CFBundleVersion.
await build({
  targets: Platform.MAC.createTarget('dir', Arch.arm64),
  config: { extends: './electron-builder.yml', buildVersion: pkg.releaseBuild === undefined ? pkg.version : String(pkg.releaseBuild) },
});
