// Keeps the title bar in place while macOS shares the window (electron/sharingBadge.m): AppKit's
// duplicate badge stays hidden, and when sharing starts or ends the traffic lights go back to
// where our 44 px bar puts them, with the purple "shared window" badge centred on them.
import { createRequire } from 'node:module';
import path from 'node:path';
import type { BrowserWindow } from 'electron';

interface SharingBadge {
  watch(onChange: () => void): void;
  align(handle: Buffer): void;
}

/** `dir` is dist-electron (inside app.asar when packaged; the module itself is unpacked).
    Without the module (not built, or not macOS) the window behaves as before. */
export function keepTitleBarWhileShared(w: BrowserWindow, dir: string, placeButtons: () => void): void {
  if (process.platform !== 'darwin') return;
  const file = path.join(dir, 'sharingBadge.node').replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  let badge: SharingBadge;
  try {
    badge = createRequire(import.meta.url)(file) as SharingBadge;
  } catch {
    return;
  }
  const align = () => { if (!w.isDestroyed()) badge.align(w.getNativeWindowHandle()); };
  badge.watch(() => {
    if (w.isDestroyed()) return;
    placeButtons();
    align();
  });
  w.on('resize', align);
}
