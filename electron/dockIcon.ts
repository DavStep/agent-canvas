// The live planet in the Dock (dockAnimator.ts decides what and when; planetIcon.ts draws it).
// The loop's dots are worked out once, a few frames at a time after launch so the window is not
// held up; each state's images are drawn from them the first time that state shows (a few
// milliseconds) and kept, so a tick only hands macOS an image it already has. The frames are
// the Dock tile's real size in pixels, so the dots stay crisp. When the app quits or crashes,
// macOS shows the bundle's icon again, which is this loop's first frame at rest (make-icon.ts).
import { execFile } from 'node:child_process';
import { app, nativeImage, powerMonitor, screen, systemPreferences, type NativeImage } from 'electron';
import { DOCK_FRAMES, DockAnimator, lowPowerIn, type DockConditions } from './dockAnimator.ts';
import { PlanetLoop, type PlanetTone } from './planetIcon.ts';

/** The Dock's tile in pixels: its size in points (com.apple.dock tilesize, 64 when unset) at the
    main display's scale, kept between 64 and 256. */
async function dockPixels(): Promise<number> {
  const points = await new Promise<number>((resolve) => {
    execFile('/usr/bin/defaults', ['read', 'com.apple.dock', 'tilesize'], { timeout: 2000 }, (err, out) => {
      const n = Number(String(out).trim());
      resolve(!err && Number.isFinite(n) && n > 0 ? n : 64);
    });
  });
  const scale = screen.getPrimaryDisplay().scaleFactor || 2;
  return Math.max(64, Math.min(256, Math.round(points * scale)));
}

function readLowPower(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('/usr/bin/pmset', ['-g'], { timeout: 2000 }, (err, out) => resolve(!err && lowPowerIn(String(out))));
  });
}

/** RGBA as the BGRA nativeImage.createFromBitmap takes. */
function bgra(rgba: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = rgba[i + 2]!; out[i + 1] = rgba[i + 1]!; out[i + 2] = rgba[i]!; out[i + 3] = rgba[i + 3]!;
  }
  return out;
}

export interface DockIcon {
  setTone(tone: PlanetTone): void;
  setEnabled(on: boolean): void;
  /** Whether any window is showing. */
  setHidden(hidden: boolean): void;
  dispose(): void;
}

/** Starts the Dock's planet (macOS only; elsewhere, and with no Dock, it does nothing). */
export function startDockIcon({ enabled }: { enabled: boolean }): DockIcon {
  const dock = app.dock;
  if (process.platform !== 'darwin' || !dock) return { setTone() {}, setEnabled() {}, setHidden() {}, dispose() {} };
  let loop: PlanetLoop | null = null;
  let scale = 2;
  /** The images of the state shown now and the one before (a state flickering back is free). */
  const images = new Map<PlanetTone, NativeImage[]>();
  const imagesFor = (tone: PlanetTone): NativeImage[] => {
    let list = images.get(tone);
    if (list) { images.delete(tone); images.set(tone, list); return list; }
    list = [];
    images.set(tone, list);
    while (images.size > 2) images.delete(images.keys().next().value!);
    return list;
  };
  const animator = new DockAnimator({
    show(index, tone, fade) {
      if (!loop || app.dock === undefined) return;
      // A crossfade's few in-between images are drawn as they show (two cached tiles mixed under
      // cached dots), not kept.
      if (fade) {
        dock.setIcon(nativeImage.createFromBitmap(bgra(loop.frame(index, tone, fade)), { width: loop.size, height: loop.size, scaleFactor: scale }));
        return;
      }
      const list = imagesFor(tone);
      const image = list[index] ??= nativeImage.createFromBitmap(bgra(loop.frame(index, tone)), { width: loop.size, height: loop.size, scaleFactor: scale });
      dock.setIcon(image);
    },
    every(ms, fn) {
      const t = setInterval(fn, ms);
      return () => clearInterval(t);
    },
  });
  let tone: PlanetTone = 'idle';
  let disposed = false;
  const set = (patch: Partial<DockConditions>) => { if (!disposed) animator.set(patch); };

  // Battery and attention: hold still while locked or asleep, in Low Power Mode, running hot, or
  // with Reduce Motion.
  const lock = () => set({ locked: true });
  const unlock = () => set({ locked: false });
  powerMonitor.on('lock-screen', lock);
  powerMonitor.on('suspend', lock);
  powerMonitor.on('unlock-screen', unlock);
  powerMonitor.on('resume', unlock);
  let hot = false;
  let lowPower = false;
  const power = () => set({ lowPower: lowPower || hot });
  const checkPower = () => { void readLowPower().then((on) => { lowPower = on; power(); }); };
  const thermal = (state: string) => { hot = state === 'serious' || state === 'critical'; power(); };
  const onThermal = (e: { state: string }) => thermal(e.state);
  powerMonitor.on('thermal-state-change', onThermal);
  powerMonitor.on('on-battery', checkPower);
  powerMonitor.on('on-ac', checkPower);
  const powerSub = systemPreferences.subscribeLocalNotification('NSProcessInfoPowerStateDidChangeNotification', checkPower);
  const reduced = () => set({ reducedMotion: systemPreferences.getAnimationSettings().prefersReducedMotion });
  const motionSub = systemPreferences.subscribeWorkspaceNotification('NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification', reduced);
  thermal(powerMonitor.getCurrentThermalState());
  checkPower();
  animator.set({ enabled, reducedMotion: systemPreferences.getAnimationSettings().prefersReducedMotion });

  // The loop's dots, a handful of frames per turn of the event loop, then the planet starts.
  void dockPixels().then((px) => {
    if (disposed) return;
    scale = screen.getPrimaryDisplay().scaleFactor || 2;
    const l = new PlanetLoop(px, DOCK_FRAMES);
    let next = 0;
    const step = () => {
      if (disposed) return;
      for (const end = Math.min(DOCK_FRAMES, next + 12); next < end; next++) l.dotsAt(next);
      if (next < DOCK_FRAMES) { setImmediate(step); return; }
      loop = l;
      animator.setTone(tone);
      animator.start();
    };
    setTimeout(step, 1500);
  });

  return {
    setTone(next) { tone = next; if (loop) animator.setTone(next); },
    setEnabled(on) { set({ enabled: on }); },
    setHidden(hidden) { set({ hidden }); },
    dispose() {
      disposed = true;
      animator.dispose();
      powerMonitor.off('lock-screen', lock);
      powerMonitor.off('suspend', lock);
      powerMonitor.off('unlock-screen', unlock);
      powerMonitor.off('resume', unlock);
      powerMonitor.off('thermal-state-change', onThermal);
      powerMonitor.off('on-battery', checkPower);
      powerMonitor.off('on-ac', checkPower);
      systemPreferences.unsubscribeLocalNotification(powerSub);
      systemPreferences.unsubscribeWorkspaceNotification(motionSub);
    },
  };
}
