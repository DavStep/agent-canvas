// `node --import tsx scripts/build-electron.ts`: bundles the main process (ESM) and the preload
// (CommonJS, as sandboxed preloads must be) into dist-electron/, and on macOS the voice call's
// on-device listener (electron/voice/listen.swift) into dist-electron/voice/listen, and the title
// bar's fix while the window is shared (electron/sharingBadge.m) into dist-electron/sharingBadge.node.
// The main process gets a stamp of dev in the checkout it was built from, for the top bar's "Update ready"
// (electron/appUpdate.ts).
import { INTEGRATION_REF } from '../shared/integrationBranch.ts';
import { execFile } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { build, type BuildOptions } from 'esbuild';
import manifest from '../package.json' with { type: 'json' };
import type { AppRelease } from '../shared/releaseVersion.ts';
import { DEMO_MEDIA } from '../shared/buildInputs.ts';
import { sourceStamp } from '../electron/appUpdate.ts';

const pkg: AppRelease = manifest;
const root = path.resolve(import.meta.dirname, '..');
const stamp = await sourceStamp(root);
/** The commit on dev the build is from: the popover's changelog lists what dev gained since. */
const commit = await promisify(execFile)('/usr/bin/git', ['rev-parse', '--verify', '--quiet', INTEGRATION_REF + '^{commit}'], { cwd: root })
  .then(r => r.stdout.trim(), () => null);

const common: BuildOptions = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  sourcemap: true,
  logLevel: 'warning',
  // playwright-core (the browser agent, server/browser) loads its own files at run time: it ships
  // as a module beside the app's others and is loaded on first use.
  external: ['electron', '@anthropic-ai/claude-agent-sdk', 'playwright-core'],
};

await Promise.all([
  build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.js', format: 'esm',
    // A public download has no trusted local checkout or source updater on the recipient's Mac.
    define: { __AC_BUILD__: process.env.AC_PUBLIC_DMG === '1' ? 'undefined'
      : JSON.stringify({ root, stamp, commit, releaseBuild: pkg.releaseBuild }) } }),
  build({ ...common, entryPoints: ['electron/preload.cts'], outfile: 'dist-electron/preload.cjs', format: 'cjs' }),
  build({ ...common, entryPoints: ['electron/previewClip.cts'], outfile: 'dist-electron/previewClip.cjs', format: 'cjs' }),
  build({ ...common, entryPoints: ['electron/previewPreload.cts'], outfile: 'dist-electron/previewPreload.cjs', format: 'cjs' }),
  build({ ...common, entryPoints: ['electron/runWheelPreload.ts'], outfile: 'dist-electron/runWheelPreload.cjs', format: 'cjs' }),
  // The local voices' helper process (electron/voice/neural/worker.ts). It sits beside main.js,
  // inside app.asar, so onnxruntime-node resolves from the app's node_modules; its native part
  // is unpacked (electron-builder.yml).
  build({ ...common, entryPoints: ['electron/voice/neural/worker.ts'], outfile: 'dist-electron/neuralWorker.js', format: 'esm',
    external: [...(common.external ?? []), 'onnxruntime-node'] }),
]);

/** The listener is optional: without the Swift compiler (or off macOS) a voice call in speech
    mode listens with the page's own speech recognition, or takes typed questions. */
async function buildListener(): Promise<void> {
  if (process.platform !== 'darwin') return;
  await mkdir('dist-electron/voice', { recursive: true });
  try {
    await promisify(execFile)('/usr/bin/swiftc', ['-O', '-o', 'dist-electron/voice/listen', 'electron/voice/listen.swift',
      '-framework', 'Speech', '-framework', 'AVFoundation'], { timeout: 300_000 });
  } catch (err) {
    process.stderr.write(`build-electron: the voice listener was not built (${(err as Error).message.split('\n')[0]}); speech mode will use typed questions.\n`);
  }
}
await buildListener();
// Shared with the chat playback test; the artifacts demo also exercises real video posters.
await copyFile(path.join(root, DEMO_MEDIA), path.join(root, 'dist-electron/demo-recording.webm'));

/** Optional too: without it a shared window shows AppKit's misplaced badge (electron/sharingBadge.m).
    Node-API is ABI-stable, so the module needs no headers and works with any Electron. */
async function buildSharingBadge(): Promise<void> {
  if (process.platform !== 'darwin') return;
  try {
    await promisify(execFile)('/usr/bin/clang', ['-O2', '-fobjc-arc', '-bundle', '-undefined', 'dynamic_lookup',
      '-framework', 'AppKit', '-mmacosx-version-min=12.0', '-o', 'dist-electron/sharingBadge.node', 'electron/sharingBadge.m'], { timeout: 120_000 });
  } catch (err) {
    process.stderr.write(`build-electron: the shared-window title bar fix was not built (${(err as Error).message.split('\n')[0]}).\n`);
  }
}
await buildSharingBadge();
