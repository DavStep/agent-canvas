// What the page keeps of every session's browser (shared/browser.ts): the small view main pushes
// (window.canvasBrowser.onViews), and nothing else. Frames are watched only by the live view that
// is on screen, one picture at a time: the last one is let go before the next is kept
// (docs/memory-performance.md).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { browserDriving, browserShown, type BrowserBridge, type BrowserFrame, type BrowserView } from '../../../shared/browser.ts';

declare global {
  interface Window { canvasBrowser?: BrowserBridge }
}

export const browserBridge = (): BrowserBridge | undefined => (typeof window === 'undefined' ? undefined : window.canvasBrowser);

// ── Views ───────────────────────────────────────────────────────────────────────────────────

let views: Record<string, BrowserView> = {};
let started = false;
const listeners = new Set<() => void>();

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether two views show the same thing. When each was sent (`at`) is not shown, so it does not count. */
const sameView = (a: BrowserView, b: BrowserView): boolean => same({ ...a, at: 0 }, { ...b, at: 0 });

/** A push names every session that has a browser; only a session whose view changed gets a new
    object, so only its chat draws again. */
export function mergeViews(old: Record<string, BrowserView>, next: Record<string, BrowserView>): Record<string, BrowserView> {
  const out: Record<string, BrowserView> = {};
  let changed = Object.keys(old).length !== Object.keys(next).length;
  for (const [id, v] of Object.entries(next)) {
    const was = old[id];
    if (was && sameView(was, v)) { out[id] = was; continue; }
    out[id] = v;
    changed = true;
  }
  return changed ? out : old;
}

/** Starts listening once there is a bridge to listen to (none in unit tests or under an older preload). */
function start(): void {
  if (started) return;
  const bridge = browserBridge();
  if (!bridge) return;
  started = true;
  bridge.onViews((next) => {
    const merged = mergeViews(views, next ?? {});
    if (merged === views) return;
    views = merged;
    for (const cb of [...listeners]) cb();
  });
}

// Listening starts with the page, so a browser already open is known when its chat first draws.
if (typeof window !== 'undefined') start();

function subscribe(cb: () => void): () => void {
  start();
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** A session's browser as it is now, without subscribing (for an event handler). */
export const browserViewOf = (sessionId: string): BrowserView | null => views[sessionId] ?? null;

/** A session's browser, or null when it has none. */
export function useBrowserView(sessionId: string): BrowserView | null {
  return useSyncExternalStore(subscribe, () => views[sessionId] ?? null, () => null);
}

export type BrowserPresence = 'none' | 'shown' | 'driving';

/** Only whether a session has a browser to show and whether the agent is using it, for parts of
    the page that should not draw again on each of its actions (the preview's tabs, the chat). */
export function useBrowserPresence(sessionId: string): BrowserPresence {
  return useSyncExternalStore(subscribe, () => {
    const v = views[sessionId];
    return browserDriving(v) ? 'driving' : browserShown(v) ? 'shown' : 'none';
  }, () => 'none');
}

// ── Frames ──────────────────────────────────────────────────────────────────────────────────

/** The picture the live view shows now: an object URL of the newest frame. */
export interface ShownFrame { url: string; width: number; height: number }

const size = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 1;

/** The newest frame of a session's browser while `active`. One frame is kept: its object URL is
    revoked when the next arrives, when watching stops and when the view goes. While the window is
    hidden nothing is watched (the picture it had stays until the window is back). */
export function useBrowserFrames(sessionId: string, active: boolean): ShownFrame | null {
  const [shown, setShown] = useState<(ShownFrame & { sessionId: string }) | null>(null);
  useEffect(() => {
    const bridge = browserBridge();
    if (!active || !bridge) return;
    let url: string | null = null;
    let live = true;
    let stop: (() => void) | null = null;
    const show = (frame: BrowserFrame): void => {
      if (!live || !frame || frame.sessionId !== sessionId || !size(frame.width) || !size(frame.height) || !frame.data?.byteLength) return;
      const next = URL.createObjectURL(new Blob([frame.data as BlobPart], { type: 'image/jpeg' }));
      if (url) URL.revokeObjectURL(url);
      url = next;
      setShown({ sessionId, url: next, width: frame.width, height: frame.height });
    };
    const sync = (): void => {
      if (document.visibilityState === 'hidden') { stop?.(); stop = null; }
      else if (!stop) stop = bridge.watch(sessionId, show);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', sync);
      stop?.();
      if (url) URL.revokeObjectURL(url);
      setShown(null);
    };
  }, [sessionId, active]);
  // Never another session's picture, even for the one draw before the effect above has run.
  return shown && shown.sessionId === sessionId ? shown : null;
}
