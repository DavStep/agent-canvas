import path from 'node:path';
import { test, expect, type Page, type Locator } from '@playwright/test';
import { dispatchedNote } from '../shared/noteHandoff.ts';
import { applyNoteOp, newNote } from '../shared/boardNotes.ts';
import { EMPTY_SETTINGS } from '../server/settingsFile.ts';
import type { Snapshot } from '../shared/types.ts';
import type { ChatItem, ChatState, ChatUpdate, ImageRef } from '../shared/chat.ts';

const project = 'folder:Sketchbook';
const note = newNote({ zone: project, col: 1, left: 256, top: 0 }, {
  title: 'Feedback Notes', text: '- Keep the horizon level\n- Match the blue sky', width: 264, height: 220,
  images: [{ id: 'ni:00000001', name: 'landscape.png', src: { kind: 'copy', file: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png' } }],
});
const snapshot: Snapshot = { generatedAt: Date.now(), demo: false, sessions: [], banners: { codex: null, claude: null },
  layout: { version: 1, assignments: {}, notes: [note], zones: [{ id: project, kind: 'folder', name: 'Sketchbook',
    folder: 'Sketchbook', path: '/projects/Sketchbook', hueIndex: 5, x: 40, y: 32 }] },
  projectChats: { '/projects/Sketchbook': 'orch' } };
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140"><rect width="320" height="140" fill="#869fae"/><circle cx="230" cy="40" r="18" fill="#eee7c6"/><path d="M0 120L90 45l65 50 40-31 125 76H0" fill="#597379"/></svg>';
const evidence = process.env.NOTE_HANDOFF_RECORDING;
test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 850 },
  reducedMotion: 'reduce', video: evidence ? { mode: 'on', size: { width: 1440, height: 850 } } : 'off' });

async function setup(page: Page, freshProject = false) {
  await page.route('http://localhost/**', route => {
    const name = new URL(route.request().url()).pathname;
    return route.fulfill({ path: path.join('web/dist', name === '/' ? 'index.html' : name) });
  });
  await page.route(/^canvas-media:/, r => r.fulfill({ contentType: 'image/svg+xml', body: picture }));
  await page.addInitScript(({ snapshot, settings, picture }) => {
    const messages: ChatItem[] = [];
    const listeners = new Map<string, (u: ChatUpdate) => void>();
    const histories = new Map<string, ChatItem[]>();
    const calls: string[] = [];
    const noop = () => {};
    const send = async (id: string, text: string, images: ImageRef[], noteId?: string) => {
      if (noteId !== snapshot.layout.notes![0]!.id) throw new Error('Missing explicit source');
      const item: ChatItem = { kind: 'user', id: 'message-' + messages.length, text, images, at: Date.now() };
      messages.push(item); calls.push(id);
      histories.set(id, [...histories.get(id) ?? [], item]);
      listeners.get(id)?.({ op: 'upsert', item });
    };
    Object.assign(window, { deliveries: messages, recipients: calls, ops: [], imageReads: 0, failImage: false });
    const testWindow = window as unknown as { ops: unknown[]; imageReads: number; failImage: boolean };
    const bridge: Record<string, unknown> = {
      onSnapshot(cb: (s: Snapshot) => void) { Object.assign(window, { publishSnapshot: cb }); cb(snapshot); return noop; },
      layoutOp: async (op: unknown) => { testWindow.ops.push(op); },
      getSettings: async () => settings,
      agentInfo: async () => ({ connection: 'claude-login', available: true, reason: null }),
      projectChat: async () => Object.values(snapshot.projectChats!)[0] ?? null,
      projectTask: async (_cwd: string, text: string, images: ImageRef[], _profile?: string, noteId?: string) => {
        await send('orch', text, images, noteId); return 'orch';
      },
      onChat(id: string, cb: (u: ChatUpdate) => void) { listeners.set(id, cb); return () => { listeners.delete(id); }; },
      openChat: async (sessionId: string) => ({ sessionId, title: 'Sketchbook orchestrator', cwd: '/projects/Sketchbook',
        provider: 'claude', owner: 'here', turn: 'idle', hasOlder: false, items: histories.get(sessionId)?.slice() ?? [], model: null, models: [], modes: [], mode: '', banner: null }),
      send,
      startAgent: async (text: string, images: ImageRef[], _profile?: string, _connection?: string, noteId?: string) => { await send('globe', text, images, noteId); return 'globe'; },
      noteChatImage: async () => {
        testWindow.imageReads++;
        if (testWindow.failImage) throw new Error('Picture unavailable');
        const image = new Image();
        image.src = 'data:image/svg+xml,' + encodeURIComponent(picture);
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext('2d')!.drawImage(image, 0, 0);
        const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!)));
        return { name: 'landscape.png', mime: 'image/png', data: new Uint8Array(await blob.arrayBuffer()) };
      },
    };
    Object.defineProperty(window, 'canvas', { value: new Proxy(bridge, { get(obj, key: string) {
      if (key in obj) return obj[key];
      if (key.startsWith('on')) return () => noop;
      return async () => null;
    } }) });
  }, { snapshot: freshProject ? { ...snapshot, projectChats: {} } : snapshot, settings: EMPTY_SETTINGS, picture });
  await page.goto('http://localhost/');
}

async function drop(page: Page, target: Locator) {
  const header = await page.locator('.bn-header').boundingBox();
  const box = await target.boundingBox();
  if (!header || !box) throw new Error('Missing note header or recipient');
  await page.mouse.move(header.x + 9, header.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 16 });
  await expect(target).toHaveClass(/is-board-drop/);
  if (evidence) await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(page.getByRole('region', { name: 'Attached note' })).toBeVisible();
}
const sent = (page: Page) => page.evaluate(() => (window as unknown as { deliveries: {text: string; images: ImageRef[]}[] }).deliveries);

test('stage a note on a project, its chat or the globe and send with an action or the keyboard', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.stack ?? e.message));
  await setup(page);
  const sheet = page.locator('.board-note');
  await expect(sheet).toBeVisible();
  const target = page.locator('.orchestrator-card');
  await expect(target).toBeVisible();
  await drop(page, target);
  const attached = page.getByRole('region', { name: 'Attached note' });
  await attached.locator('summary').click();
  await expect(attached.getByText('Keep the horizon level')).toBeVisible();
  await expect(attached.getByAltText('landscape.png')).toBeVisible();
  expect(await sent(page)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { imageReads: number }).imageReads)).toBe(0);
  await attached.getByText('Open source note').click();
  await expect(sheet).toBeInViewport();
  if (evidence) await page.waitForTimeout(850);
  await attached.getByText('Implement as in note').click();
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  const [message] = await sent(page);
  expect(message!.text).toContain('Implement the changes');
  expect(message!.text).toContain(note.text);
  expect(message!.text).toContain(note.id);
  expect(message!.images[0]!.dataUrl).toMatch(/^data:image\/png;base64,/);
  await expect(page.locator('.t-you').getByText('Open source note')).toBeVisible();
  await expect(sheet.locator('.bn-dispatched')).toHaveCount(0);
  // Simulate the provider completing its delegation. Exercise actual attribution, layout and snapshot rendering.
  const owner: ChatItem = { kind: 'user', id: 'message-0', text: message!.text, images: [], at: Date.now() - 1 };
  const call: ChatItem = { kind: 'tool', id: 'dispatch', tool: 'mcp', name: 'project/create_chat', target: 'Landscape feedback',
    status: 'done', output: 'worker', exitCode: null, at: Date.now(), diffs: [] };
  const id = dispatchedNote(call, { items: [owner, call] } as ChatState);
  expect(id).toBe(note.id);
  const layout = applyNoteOp(snapshot.layout, { type: 'editNote', id: id!, patch: {
    dispatched: { recipient: 'orch', name: 'Orchestrator · Sketchbook', at: call.at } } });
  await page.evaluate(s => (window as unknown as {publishSnapshot(s: Snapshot):void}).publishSnapshot(s), { ...snapshot, layout });
  await expect(sheet.getByText('Sent to Orchestrator · Sketchbook')).toBeVisible();
  if (evidence) await page.waitForTimeout(800);
  await drop(page, page.locator('.chat-screen:not([inert])'));
  await page.getByRole('button', { name: 'Plan it first' }).click();
  await expect.poll(async () => (await sent(page))[1]?.text).toContain('set_plan');
  await drop(page, page.locator('.agent-btn'));
  await page.getByRole('button', { name: 'Ask questions' }).click();
  await expect.poll(async () => (await sent(page))[2]?.text).toContain('clarifying questions');
  await sheet.focus();
  await page.keyboard.press('Tab'); // title
  await page.keyboard.press('Tab'); // send menu
  const destinations = sheet.getByRole('combobox', { name: 'Send to orchestrator…' });
  await expect(destinations).toBeFocused();
  await destinations.press('ArrowDown');
  const menu = page.getByRole('listbox', { name: 'Send to orchestrator…' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('s');
  await expect(menu.getByRole('option', { name: /Sketchbook/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(attached).toBeVisible();
  const field = page.locator('.composer textarea');
  await field.fill('Compare the colours first.');
  await page.evaluate(() => { (window as unknown as {failImage: boolean}).failImage = true; });
  await field.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Picture unavailable' })).toBeVisible();
  expect((await sent(page)).length).toBe(3);
  await page.evaluate(() => { (window as unknown as {failImage: boolean}).failImage = false; });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(async () => (await sent(page))[3]?.text).toContain('Compare the colours first.');
  expect(await page.evaluate(() => (window as unknown as {recipients: string[]}).recipients)).toEqual(['orch', 'orch', 'globe', 'orch']);
  expect(await page.evaluate(() => (window as unknown as {ops: {type:string}[]}).ops.filter(o => o.type === 'moveNote'))).toEqual([]);
  expect(errors).toEqual([]);
  if (evidence) {
    await page.waitForTimeout(800);
    const video = page.video()!;
    await page.close();
    await video.saveAs(evidence);
  }
});

test('a drop on an unstarted project stages the first message and keeps the source through session creation', async ({ page }) => {
  await setup(page, true);
  await drop(page, page.locator('.orchestrator-card'));
  await expect(page.locator('.agent-start')).toBeVisible();
  expect(await sent(page)).toHaveLength(0);
  await page.getByRole('button', { name: 'Plan it first' }).click();
  await expect(page.locator('.t-you').getByText('Open source note')).toBeVisible();
  expect((await sent(page))[0]!.text).toContain('set_plan');
});
