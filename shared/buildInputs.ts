// Keep ls-tree, status, log, and the update script on the same set of shipped inputs.
// The demo recording is copied into dist-electron by build-electron.ts.
export const DEMO_MEDIA = 'fixtures/media/preview.webm';
export const BUILD_INPUTS = [
  'web', 'electron', 'server', 'shared', 'build', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'electron-builder.yml', 'scripts/build-electron.ts', 'scripts/package-mac.ts', DEMO_MEDIA,
];
export const BUILD_PATHS = [...BUILD_INPUTS, ':(exclude,glob)**/*.test.*', ':(exclude,glob)*/**/fixtures/**'];

// ls-tree does not accept exclusion pathspecs.
export function shippedInput(file: string): boolean {
  return file === DEMO_MEDIA || !/(^|\/)[^/]*\.test\.[^/]*$|(^|\/)fixtures\//.test(file);
}
