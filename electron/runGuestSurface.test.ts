import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents, WebPreferences } from 'electron';
import { expect, it } from 'vitest';
import type { RunGuestGrant } from '../shared/bridge.ts';
import { previewWebPreferences } from './preview.ts';
import { claimRunGuest, runGuestSurface, watchRunGuestAttachments } from './runGuestSurface.ts';

function fixture() {
  const embedder = Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents;
  const invitations: RunGuestGrant[] = [];
  const host = runGuestSurface({ webContents: embedder } as BrowserWindow, event => {
    if ('src' in event) invitations.push(event);
  });
  watchRunGuestAttachments(embedder);
  const controller = new AbortController();
  const prefs = previewWebPreferences('preview-test');
  const pending = host.createView(prefs, controller.signal);
  return { embedder, invite: invitations[0]!, pending, controller, prefs };
}

it('binds a single invitation to its embedder and partition and supplies main-owned preferences', async () => {
  const { embedder, invite, pending, controller, prefs } = fixture();
  const other = new EventEmitter() as unknown as WebContents;
  const supplied: WebPreferences = { preload: '/unwanted', sandbox: false };
  expect(claimRunGuest(other, supplied, { ...invite })).toBe(false);
  expect(claimRunGuest(embedder, supplied, { ...invite, src: 'about:blank' })).toBe(false);
  expect(claimRunGuest(embedder, supplied, { ...invite, partition: 'other' })).toBe(false);
  expect(claimRunGuest(embedder, supplied, { ...invite, webpreferences: 'unexpected' })).toBe(false);
  expect(claimRunGuest(embedder, supplied, { ...invite, preload: '/unwanted' })).toBe(false);
  expect(claimRunGuest(embedder, supplied, { ...invite })).toBe(true);
  expect(supplied).toEqual({ ...prefs, preload: expect.stringMatching(/[/]runWheelPreload\.cjs$/), disablePopups: true, webSecurity: true });
  expect(claimRunGuest(embedder, {}, { ...invite })).toBe(false);
  controller.abort();
  await expect(pending).rejects.toThrow('attachment ended');
});

it('closes a late guest when the card unmounts between claiming and first commit', async () => {
  const { embedder, invite, controller, pending } = fixture();
  expect(claimRunGuest(embedder, {}, { ...invite })).toBe(true);
  controller.abort();
  await expect(pending).rejects.toThrow('attachment ended');
  let closed = false;
  const guest = Object.assign(new EventEmitter(), { getURL: () => invite.src, isDestroyed: () => false, close: () => { closed = true; } });
  embedder.emit('did-attach-webview', {}, guest as unknown as WebContents);
  guest.emit('dom-ready');
  expect(closed).toBe(true);
});
