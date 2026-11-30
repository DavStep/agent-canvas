// For the tests in this folder: a `window.canvasBrowser` that records what the page asked of it and
// lets a test push views and frames as the main process would. The store listens once per page, so
// a test file installs one and keeps it.
import type { BrowserBridge, BrowserFrame, BrowserView } from '../../../shared/browser.ts';

export const browserView = (patch: Partial<BrowserView> = {}): BrowserView => ({
  sessionId: 's1', phase: 'driving', target: 'page', url: 'http://localhost:5173/', title: 'Demo', recording: false,
  action: null, download: null, app: null, viewport: { width: 1280, height: 800 }, asking: null, at: 1, ...patch,
});

export const browserFrame = (patch: Partial<BrowserFrame> = {}): BrowserFrame => ({
  sessionId: 's1', data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 1280, height: 800, at: 1, ...patch,
});

export interface FakeBrowser {
  /** `watch s1`, `unwatch s1`, `stop s1`, `allow s1`, in the order they were asked. */
  calls: string[];
  /** Every session's browser, as a push from main. */
  push(views: BrowserView[]): void;
  /** A frame, to whoever watches its session. */
  frame(frame: BrowserFrame): void;
  /** How many watch a session now. */
  watching(sessionId: string): number;
}

export function installFakeBrowser(): FakeBrowser {
  let listener: ((views: Record<string, BrowserView>) => void) | null = null;
  const watchers = new Map<string, Set<(frame: BrowserFrame) => void>>();
  const calls: string[] = [];
  let now: Record<string, BrowserView> = {};
  const bridge: BrowserBridge = {
    // As the real one: every session's browser now, then each change.
    onViews(cb) { listener = cb; cb(now); return () => { listener = null; }; },
    watch(sessionId, cb) {
      calls.push(`watch ${sessionId}`);
      const set = watchers.get(sessionId) ?? new Set();
      watchers.set(sessionId, set);
      set.add(cb);
      return () => { calls.push(`unwatch ${sessionId}`); set.delete(cb); };
    },
    stop: async (sessionId) => { calls.push(`stop ${sessionId}`); },
    allow: async (sessionId) => { calls.push(`allow ${sessionId}`); },
  };
  window.canvasBrowser = bridge;
  return {
    calls,
    push: (views) => { now = Object.fromEntries(views.map((v) => [v.sessionId, v])); listener?.(now); },
    frame: (frame) => { for (const cb of [...(watchers.get(frame.sessionId) ?? [])]) cb(frame); },
    watching: (sessionId) => watchers.get(sessionId)?.size ?? 0,
  };
}

/** Object URLs, counted: jsdom has none. `live` holds the ones made and not yet revoked. */
export function stubObjectUrls(): { live: Set<string>; made: string[]; restore(): void } {
  const live = new Set<string>();
  const made: string[] = [];
  const was = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  URL.createObjectURL = () => {
    const url = `blob:test/${made.length + 1}`;
    made.push(url);
    live.add(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => { live.delete(url); };
  return { live, made, restore: () => { URL.createObjectURL = was.create; URL.revokeObjectURL = was.revoke; } };
}
