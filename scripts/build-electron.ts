// `node --import tsx scripts/build-electron.ts`: bundles the main process (ESM) and the preload
// (CommonJS, as sandboxed preloads must be) into dist-electron/. The main process gets a stamp of
// the checkout it was built from, for the top bar's "Update available" (electron/appUpdate.ts).
import path from 'node:path';
import { build, type BuildOptions } from 'esbuild';
import { sourceStamp } from '../electron/appUpdate.ts';

const root = path.resolve(import.meta.dirname, '..');
const stamp = await sourceStamp(root);

const common: BuildOptions = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  sourcemap: true,
  logLevel: 'warning',
  external: ['electron', '@anthropic-ai/claude-agent-sdk'],
};

await Promise.all([
  build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.js', format: 'esm',
    define: { __AC_BUILD__: JSON.stringify({ root, stamp }) } }),
  build({ ...common, entryPoints: ['electron/preload.cts'], outfile: 'dist-electron/preload.cjs', format: 'cjs' }),
  build({ ...common, entryPoints: ['electron/previewClip.cts'], outfile: 'dist-electron/previewClip.cjs', format: 'cjs' }),
  build({ ...common, entryPoints: ['electron/previewPreload.cts'], outfile: 'dist-electron/previewPreload.cjs', format: 'cjs' }),
]);
