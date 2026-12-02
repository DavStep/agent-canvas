import { z } from 'zod';
import { runDevices, type RunDevice } from '../../../shared/projectRun.ts';

export interface Size { width: number; height: number }
export const devices = {
  phone: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
};
const dimension = z.number().int().min(1).max(8192);
const size = z.object({ width: dimension, height: dimension });
const prefs = z.object({
  device: z.enum(runDevices).optional(),
  rotated: z.boolean().optional(),
  actual: z.boolean().optional(),
  frame: size.optional(),
  viewport: size.optional(),
});
export type FramePrefs = z.infer<typeof prefs>;
export const prefsKey = (root: string, id: string) => 'agent-canvas:run-frame:' + JSON.stringify([root, id]);
export function readFrame(key: string): FramePrefs {
  try { return prefs.parse(JSON.parse(localStorage.getItem(key) ?? '{}')); } catch { return {}; }
}
export function writeFrame(key: string, value: FramePrefs) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Usable without storage. */ }
}
const turn = ({ width, height }: Size) => ({ width: height, height: width });
export function rotateFrame(p: FramePrefs): FramePrefs {
  return { ...p, rotated: !p.rotated, frame: p.frame && turn(p.frame), viewport: p.viewport && turn(p.viewport) };
}
export function frameGeometry(p: FramePrefs, hint: RunDevice, capacity: number, maxHeight = Infinity) {
  const choice = p.device ?? hint;
  const preset = devices[choice === 'fit' ? (hint === 'fit' ? 'desktop' : hint) : choice];
  const viewport = p.viewport ?? (p.rotated ? turn(preset) : preset);
  const scale = Math.min(1, 720 / viewport.width, 560 / viewport.height);
  const preferred = p.frame ?? { width: viewport.width * scale, height: viewport.height * scale };
  const fit = Math.min(1, Math.max(1, capacity) / preferred.width, Math.max(1, maxHeight) / preferred.height);
  const frame = { width: Math.max(1, Math.round(preferred.width * fit)), height: Math.max(1, Math.round(preferred.height * fit)) };
  return { viewport: choice === 'fit' ? frame : viewport, frame, locked: !!p.device && p.device !== 'fit' };
}
export function resizeFrame(p: FramePrefs, g: ReturnType<typeof frameGeometry>, dx: number, dy: number): FramePrefs {
  const clamp = (n: number) => Math.round(Math.min(2400, Math.max(120, n)));
  if (g.locked) {
    const ratio = g.viewport.width / g.viewport.height;
    const width = Math.max(120, Math.min(2400, 2400 * ratio, g.frame.width + (Math.abs(dx) >= Math.abs(dy) ? dx : dy * ratio)));
    return { ...p, frame: { width: Math.round(width), height: Math.round(width / ratio) } };
  }
  const frame = { width: clamp(g.frame.width + dx), height: clamp(g.frame.height + dy) };
  const reflow = (display: number, previous: number, logical: number) => {
    const delta = (display - previous) * (p.actual ? 1 : logical / previous);
    return Math.max(1, Math.min(8192, Math.round(logical + delta)));
  };
  return { ...p, frame, viewport: {
    width: reflow(frame.width, g.frame.width, g.viewport.width),
    height: reflow(frame.height, g.frame.height, g.viewport.height),
  } };
}
