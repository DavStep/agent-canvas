// Real ChatScreen, provider history mapping, preload gesture and protocol handler.
// Only the scheme transport, session source and external app are substituted.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium, type Locator } from 'playwright-core';
import { expect, it } from 'vitest';
import { chatFile } from '../../../electron/chatFiles.ts';
import { serveChatMedia } from '../../../electron/chatMedia.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { codexItem } from '../../../server/engines/codex/map.ts';
import { withFiles } from '../../../shared/attachments.ts';
import type { ChatState, ChatItem } from '../../../shared/chat.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const fixture = `
import { createRoot } from 'react-dom/client';
import { useOverlayOpen } from './web/src/preview/useOverlayOpen.ts';
import { ChatScreen } from './web/src/chat/ChatScreen.tsx';
import { primeChat, readChat } from './web/src/chat/useChat.ts';
import { chatFileGesture } from './electron/chatFileGesture.ts';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/geist-mono/400.css';
function Preview() {
  return useOverlayOpen() ? null : <div id="preview" />;
}
const clicked = chatFileGesture();
window.canvas.chatFile = (...args) => args[3] === 'info' || clicked(...args)
  ? window.act(...args) : Promise.reject(new Error('Owner click required'));
const app = createRoot(document.querySelector('#root'));
const plan = { title: 'Check the recording', done: 1, total: 3, owner: window.id, status: 'active',
  steps: ['Prepare files', 'Review playback', 'Check controls'].map((title, i) => ({
    id: String(i), title, status: ['done','active','pending'][i], word: ['Done','In progress','To do'][i]
  })) };
window.show = () => app.render(<><Preview /><ChatScreen sessionId={window.id} sessions={[]} mode="panel" plan={plan}
  layout={{zones: [], assignments: {}}} now={5000} panelWidth={380} accounts={null} banners={{codex:null,claude:null}}
  onBack={() => app.render(null)} /></>);
window.select = id => { primeChat(id); window.id = id; window.show(); };
window.readChat = readChat;
window.show();
`;

async function clickPlay(player: Locator) {
  await player.hover();
  const rect = (await player.boundingBox())!;
  await player.click({ position: { x: 24, y: rect.height - 48 } });
}

// Presentation callbacks, not metadata or a clock alone, prove frames are being decoded.
async function frames(player: Locator) {
  const times = await player.evaluate(async (node: HTMLVideoElement) => {
    const frame = () => new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(JSON.stringify({ time: node.currentTime, ready: node.readyState, paused: node.paused, error: node.error?.message }))), 2500);
      node.requestVideoFrameCallback((_, m) => { clearTimeout(timer); resolve(m.mediaTime); });
    });
    const a = await frame(), b = await frame();
    // The one-second repo fixture can loop during an entrance or exit.
    return node.loop && b < a ? [b, await frame()] : [a, b];
  });
  expect(times[1]!).toBeGreaterThan(times[0]!);
}

it.skipIf(!testBrowserReady())('expands playing Markdown clips and sent attachments in a narrow chat, live and after reopen', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sent-video-'));
  try {
    const session = 'codex:video';
    const clip = process.env.SENT_VIDEO_CLIP ?? path.join(root, 'fixtures/media/preview.webm');
    const shots = process.env.SENT_VIDEO_SHOTS;
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
    page.setDefaultTimeout(4000);
    const bundle = await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, outdir: 'out',
      bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
    const state: ChatState = { sessionId: session, provider: 'codex', owner: 'here', title: 'Video review', cwd: '/project',
      items: [{ id: 'before', kind: 'assistant', text: 'Ready for the next recording.', at: 1000, streaming: false }],
      hasOlder: false, turn: 'idle', model: null, models: [], mode: 'default', modes: [], banner: null };
    const actions: string[] = [];
    const host = { downloads: dir, artifacts: dir, state: (s: string) => s === session ? state : null,
      choose: async () => null, open: async (file: string) => { actions.push(file); return ''; }, reveal: () => { actions.push('reveal'); } };
    await page.route('http://video.test/', route => route.fulfill({
      headers: { 'Permissions-Policy': 'fullscreen=()' }, contentType: 'text/html',
      body: '<!doctype html><body><div id="root"></div></body>',
    }));
    await page.route('http://video.test/item/**', async route => {
      const req = route.request();
      const response = await serveChatMedia(new Request(req.url().replace('http://video.test/item/', 'canvas-media://item/'),
        { method: req.method(), headers: req.headers() }), host.state, async () => { throw Error('Unexpected file fetch'); });
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
    });
    await page.goto('http://video.test/');
    await page.exposeFunction('act', (...args: [string, string, string, string]) => chatFile(host, ...args));
    await page.exposeFunction('historyState', (id: string) => id === session ? state : {
      ...state, sessionId: id, items: [{ id: 'switched', kind: 'assistant', text: id, at: 4000, streaming: false }],
    });
    const image = await page.evaluate(id => {
      const w = window as any;
      w.id = id;
      w.canvas = { openChat: async (session: string) => {
        if (session === 'codex:second') await new Promise(resolve => { w.releaseSecond = resolve; });
        return w.historyState(session);
      }, closeChat() {}, onChat: (_: string, cb: unknown) => { w.push = cb; return () => {}; },
        canOpenInEditor: async () => false, onPreviewZoom: () => () => {}, onAccountsChanged: () => () => {} };
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#305465'; ctx.fillRect(0, 0, 300, 150);
      ctx.fillStyle = 'white'; ctx.font = '28px sans-serif'; ctx.fillText('Still frame', 83, 84);
      return canvas.toDataURL();
    }, session);
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'components/boardShell.css', 'sidePanel.css', 'micro/micro.css', 'safety/safety.css', 'plans/plans.css', 'motion.css'])
      await page.addStyleTag({ path: path.join(root, 'web/src', file) });
    await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
    await page.addStyleTag({ content: '#root{display:flex;--panel-w:380px;--panel-spare:400px}#preview{position:fixed;inset:0 0 0 400px;z-index:9999;background:var(--panel)}' });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text.replaceAll('canvas-media://item/', '/item/') });
    await page.locator('.cs-plan.is-active').waitFor();
    const text = withFiles('codex', 'Can you check the timing here?', [{ name: path.basename(clip), path: clip }]);
    const push = async (item: ChatItem) => {
      state.items.push(item);
      await page.evaluate(item => (window as any).push({ op: 'upsert', item }), item);
    };
    await push({ kind: 'user', id: 'live', at: 2000, text, images: [{ mime: 'image/png', dataUrl: image }] });
    const dialog = page.locator('dialog.img-viewer');
    const small = page.locator('.t-you video');
    const large = dialog.locator('video');
    const expand = page.getByRole('button', { name: 'Expand video' });
    const timestamp = (el: HTMLVideoElement) => el.currentTime;
    for (const phase of ['live', 'history']) {
      await page.locator('.t-you-images img').waitFor();
      await expect.poll(() => small.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
      if (process.env.SENT_VIDEO_INCOMPLETE) await page.getByText('Incomplete file.', { exact: false }).waitFor();
      await small.scrollIntoViewIfNeeded();
      expect(await small.evaluate(v => {
        const b = v.getBoundingClientRect();
        return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === v;
      })).toBe(true);
      await small.evaluate((v: HTMLVideoElement) => { v.muted = true; v.playbackRate = 0.5; v.loop = true; });
      await clickPlay(small);
      await frames(small);
      await small.evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 0.2; });
      await expand.scrollIntoViewIfNeeded();
      const top = await page.locator('.thread').evaluate(el => el.scrollTop);
      if (shots) await page.locator('.chat-screen').screenshot({ path: path.join(shots, phase + '.png') });
      await expand.click();
      expect(await large.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      expect(await large.evaluate(timestamp)).toBeCloseTo(0.2);
      await clickPlay(large);
      await frames(large);
      expect(await large.evaluate(timestamp)).toBeGreaterThan(0.2);
      expect(await dialog.locator('.img-close svg').evaluate(el => getComputedStyle(el).stroke)).not.toBe('none');
      expect(await page.locator('video').count()).toBe(1);
      expect((await large.boundingBox())!.width).toBeGreaterThan(700);
      await large.evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 0.65; });
      // Seek to a different part of longer recordings, and check the presented frame there.
      if (await large.evaluate((v: HTMLVideoElement) => v.duration > 3)) {
        await large.evaluate((v: HTMLVideoElement) => { v.currentTime = 2; return v.play(); });
        await frames(large);
        expect(await large.evaluate(timestamp)).toBeGreaterThan(2);
        await large.evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 0.65; });
      }
      await expect.poll(() => large.evaluate((v: HTMLVideoElement) => !v.seeking && v.readyState >= 2)).toBe(true);
      expect(await large.evaluate(timestamp)).toBeCloseTo(0.65);
      if (shots && phase === 'history') await page.screenshot({ path: path.join(shots, 'expanded.png') });
      if (phase === 'live') await page.keyboard.press('Escape');
      else await dialog.getByRole('button', { name: 'Close video' }).click();
      await dialog.waitFor({ state: 'detached' });
      expect(await small.evaluate(timestamp)).toBeCloseTo(0.65);
      await expect.poll(() => expand.evaluate(el => document.activeElement === el)).toBe(true);
      expect(await page.locator('.thread').evaluate(el => el.scrollTop)).toBeCloseTo(top);
      if (phase === 'live') {
        await page.getByRole('button', { name: 'Close chat' }).click();
        await small.waitFor({ state: 'detached' });
        state.items[1] = codexItem({ type: 'userMessage', id: 'persisted', clientId: null, content: [
          { type: 'text', text, text_elements: [] }, { type: 'image', url: image }] }, 2000, 'fallback')!;
        await page.evaluate(() => (window as any).show());
      }
    }
    const open = page.getByRole('button', { name: 'Open original' });
    await open.evaluate(el => (el as HTMLElement).click());
    await page.getByText('Couldn’t open the file.').waitFor();
    expect(actions).toEqual([]);
    await page.getByRole('button', { name: 'View image 1' }).click();
    await dialog.locator('img').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Open original' }).click();
    await expect.poll(() => actions).toEqual([await fs.realpath(clip)]);
    const unsupported = path.join(dir, 'inbox', 'Unsupported video.mp4');
    await fs.mkdir(path.dirname(unsupported));
    await fs.writeFile(unsupported, 'invalid media');
    await push({ kind: 'user', id: 'unsupported', at: 3000, images: [], text: withFiles('codex', '', [{ name: 'Unsupported video.mp4', path: unsupported }]) });
    const last = page.locator('.t-you').last();
    await last.getByText('Can’t play this video here.').waitFor();
    await last.getByText('Open original').click();
    await expect.poll(() => actions).toEqual([await fs.realpath(clip), await fs.realpath(unsupported)]);
    await last.getByText('Show in Finder').click();
    await expect.poll(() => actions.at(-1)).toBe('reveal');
    if (shots) await page.locator('.chat-screen').screenshot({ path: path.join(shots, 'fallback.png') });

    // Same path as a recording linked in an assistant's Markdown. The pane
    // already has history, so expanding must leave a nonzero scroll offset intact.
    const reply = '- **Lighting** — Review the highlights in this clip.\n\n[Landscape test](<' + clip + '>)';
    await push({ kind: 'assistant', id: 'reply', at: 4000, text: reply, streaming: false });
    const movie = page.locator('.t-reply video');
    const button = page.locator('.t-reply').getByRole('button', { name: 'Expand video' });
    const thread = page.locator('.thread');
    const playback = (v: HTMLVideoElement) => ({
      time: v.currentTime, paused: v.paused, volume: v.volume, muted: v.muted, speed: v.playbackRate,
      controls: v.controls, fit: getComputedStyle(v).objectFit, fullscreen: document.fullscreenElement !== null,
    });
    expect(await page.evaluate(() => document.fullscreenEnabled)).toBe(false);
    for (const phase of ['live', 'history']) {
      await expect.poll(() => movie.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
      await movie.scrollIntoViewIfNeeded();
      const player = await movie.elementHandle();
      const start = await movie.evaluate((v: HTMLVideoElement) => {
        v.loop = true; v.volume = 0.35; v.muted = true; v.playbackRate = 0.5;
        v.currentTime = v.duration > 6 ? 5 : 0.1;
        return v.currentTime;
      });
      // A reply must not play over an earlier sent clip.
      await small.evaluate((v: HTMLVideoElement) => { v.muted = true; return v.play(); });
      await clickPlay(movie);
      await frames(movie);
      expect(await small.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      await movie.hover();
      expect(await movie.getAttribute('controlslist')).toBe('nofullscreen');
      expect(await button.count()).toBe(1);
      const bounds = (await movie.boundingBox())!;
      const top = await thread.evaluate(el => el.scrollTop);
      expect(top).toBeGreaterThan(0);
      if (shots) await page.locator('.chat-screen').screenshot({ path: path.join(shots, phase + '-inline.png') });
      const before = await movie.evaluate(playback);
      expect(before.paused).toBe(false);
      if (phase === 'live') await button.click();
      else await button.press('Enter');
      await page.locator('#preview').waitFor({ state: 'detached' });
      expect(await large.evaluate((v, previous) => v === previous, player)).toBe(true);
      await frames(large);
      await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished.then(() => null))));
      const expanded = (await large.boundingBox())!;
      expect(bounds.width).toBeLessThan(380);
      expect(expanded.width).toBeGreaterThan(900);
      expect(expanded.height).toBeGreaterThan(500);
      expect(expanded.x + expanded.width).toBeLessThanOrEqual(1100);
      expect(expanded.y + expanded.height).toBeLessThanOrEqual(700);
      expect(await large.evaluate((v: HTMLVideoElement) => {
        const r = v.getBoundingClientRect();
        return document.elementFromPoint(r.x + 30, r.y + 30) === v;
      })).toBe(true);
      const during = await large.evaluate(playback);
      expect(during).toMatchObject({ ...before, time: expect.any(Number), fit: 'contain', fullscreen: false, controls: true });
      if (start === 5) expect(during.time).toBeGreaterThanOrEqual(before.time);
      await large.hover();
      if (shots) await page.screenshot({ path: path.join(shots, phase + '-viewer.png') });
      if (phase === 'live') {
        await large.focus();
        await page.keyboard.press('Escape');
      } else {
        await large.evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 0.65; v.muted = false; v.volume = 0.7; });
        await dialog.getByRole('button', { name: 'Close video' }).click();
      }
      await dialog.waitFor({ state: 'detached' });
      await page.locator('#preview').waitFor();
      if (phase === 'live') await frames(movie);
      const after = await movie.evaluate(playback);
      if (phase === 'live' && start === 5) expect(after.time).toBeGreaterThan(during.time);
      expect(after).toMatchObject(phase === 'live' ? { ...before, time: expect.any(Number) }
        : { ...before, paused: true, time: 0.65, volume: 0.7, muted: false });
      expect(await movie.evaluate((v, previous) => v === previous, player)).toBe(true);
      expect(await thread.evaluate(el => el.scrollTop)).toBeCloseTo(top);
      if (phase === 'live' && shots) await page.locator('.chat-screen').screenshot({ path: path.join(shots, 'returned.png') });
      expect(await button.evaluate(el => document.activeElement === el)).toBe(true);
      if (shots) await fs.writeFile(path.join(shots, phase + '-bounds.json'), JSON.stringify({ bounds, expanded, before, during, after, top }));
      if (phase === 'live') {
        await page.getByRole('button', { name: 'Close chat' }).click();
        await movie.waitFor({ state: 'detached' });
        state.items[state.items.length - 1] = codexItem({ type: 'agentMessage', id: 'persisted-reply', text: reply,
          phase: 'final_answer', moderation: null, memoryCitation: null, delivery: null, questions: null }, 4000, 'fallback')!;
        await page.evaluate(() => (window as any).show());
      }
    }
    // A fast selection change must tear down an open viewer and stop its audio.
    await button.press('Space');
    await clickPlay(large);
    await frames(large);
    const old = await large.elementHandle();
    await page.evaluate(() => (window as any).select('codex:second'));
    await dialog.waitFor({ state: 'detached' });
    await page.evaluate(() => (window as any).select('codex:third'));
    await page.getByText('codex:third', { exact: true }).waitFor();
    await page.evaluate(() => (window as any).releaseSecond());
    await page.waitForFunction(() => (window as any).readChat('codex:second') === null);
    expect(await page.evaluate(() => (window as any).readChat('codex:video'))).toBeNull();
    expect(await page.getByText('codex:third', { exact: true }).isVisible()).toBe(true);
    expect(await old!.evaluate((v: HTMLVideoElement) => !v.isConnected && v.paused)).toBe(true);
    expect(await page.locator('video,dialog').count()).toBe(0);
  } finally {
    await browser.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}, 40000);
