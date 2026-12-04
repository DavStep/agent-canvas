// Run guests are embedded by Chromium in the card. Main still owns their creation,
// partition, navigation policy and lifetime. The renderer receives a one-use blank URL.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { BrowserWindow, WebContents, WebPreferences } from 'electron';
import type { RunGuestGrant } from '../shared/bridge.ts';
import { type PreviewHost, type PreviewView } from './preview.ts';
import { runGuestActivity } from './runGuestActivity.ts';
import { runPageDevice } from './runPageDevice.ts';

type Grant = { partition: string; claimed: boolean; prefs: WebPreferences; ready(guest: WebContents): void };
const grants = new WeakMap<WebContents, Map<string, Grant>>();

export function claimRunGuest(embedder: WebContents, prefs: WebPreferences, params: Record<string, string>): boolean {
  const grant = grants.get(embedder)?.get(params.src ?? '');
  if (!grant || grant.claimed || params.partition !== grant.partition) return false;
  // The element supplies only its invitation and partition. Never inherit a preload,
  // Blink switch, popup permission or renderer-supplied web preference.
  if (params.preload || params.webpreferences || params.nodeintegration || params.disablewebsecurity ||
      params.allowpopups || params.plugins || params.blinkfeatures || params.disableblinkfeatures) return false;
  for (const key of Object.keys(prefs)) Reflect.deleteProperty(prefs, key);
  Object.assign(prefs, grant.prefs, { preload: path.join(import.meta.dirname, 'runWheelPreload.cjs'), webSecurity: true, disablePopups: true });
  grant.claimed = true;
  return true;
}

export function watchRunGuestAttachments(embedder: WebContents) {
  embedder.on('did-attach-webview', (_event, guest) => {
    if (!grants.has(embedder)) return;
    guest.once('dom-ready', () => {
      const grant = grants.get(embedder)?.get(guest.getURL());
      if (grant?.claimed) grant.ready(guest);
      else if (!guest.isDestroyed()) guest.close();
    });
  });
}

export function runGuestSurface(window: BrowserWindow, notify: (event: RunGuestGrant | { focus: true }) => void): Pick<PreviewHost, 'createView' | 'removeView'> {
  return {
    async createView(prefs, signal) {
      const embedder = window.webContents;
      const src = 'about:blank#run-' + randomUUID();
      const pending = grants.get(embedder) ?? new Map<string, Grant>();
      grants.set(embedder, pending);
      const startup = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
      const guest = await new Promise<WebContents>((resolve, reject) => {
        const clean = () => {
          pending.delete(src);
          startup.removeEventListener('abort', cancel);
          embedder.off('destroyed', cancel);
          embedder.off('render-process-gone', cancel);
        };
        const cancel = () => { clean(); reject(new Error('Run guest attachment ended.')); };
        if (startup.aborted || embedder.isDestroyed()) { cancel(); return; }
        startup.addEventListener('abort', cancel, { once: true });
        embedder.once('destroyed', cancel);
        embedder.once('render-process-gone', cancel);
        pending.set(src, { prefs, partition: prefs.partition, claimed: false, ready: wc => { clean(); resolve(wc); } });
        try { notify({ src, partition: prefs.partition }); } catch { cancel(); }
      });
      const activity = runGuestActivity(guest);
      guest.once('did-navigate', () => guest.navigationHistory.clear());
      guest.on('did-start-loading', activity.resume);
      guest.on('did-stop-loading', activity.settled);
      guest.debugger.on('detach', activity.detached);
      guest.once('destroyed', activity.dispose);
      guest.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          event.preventDefault();
          if (!embedder.isDestroyed()) { embedder.focus(); notify({ focus: true }); }
        }
      });
      let visible: boolean | undefined;
      return {
        webContents: guest,
        detectDevice: () => guest.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + runPageDevice.toString() + ')()' }]),
        setVisible(next) {
          if (visible !== next) { visible = next; activity.show(next); }
        },
      } satisfies PreviewView;
    },
    removeView() { /* The renderer owns the embedding element. */ },
  };
}
