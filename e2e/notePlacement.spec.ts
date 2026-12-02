import { pickDropdown } from './dropdown.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { newNote, type NoteItem } from '../shared/boardNotes.ts';

// Plain headless browser. This suite never starts Electron or reads an installed profile.
test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined });
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5WaroAAAAASUVORK5CYII=';
const original = newNote({ zone: null, x: 40, y: 32 }, {
  title: 'Feedback Notes', width: 386, height: 440, text: '- Keep this list\n- [ ] Review',
  images: [{ id: 'ni:00000001', name: 'first.png', src: { kind: 'copy', file: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png' },
    displayWidth: 120, natural: { width: 320, height: 180 } }],
});
const saved = (page: Page) => page.evaluate((): NoteItem => JSON.parse(localStorage.getItem('layout')!).notes[0]);
const box = async (loc: Locator) => (await loc.boundingBox())!;
const position = (page: Page) => page.evaluate(() => {
  const rect = document.querySelector('.board-note')!.getBoundingClientRect();
  return [rect.x, rect.y, getComputedStyle(document.querySelector('.board')!).transform];
});

test('note placement, native image drag, external file drop, resizing and reload', async ({ page }) => {
  const js = await build({ entryPoints: ['e2e/notePlacementFixture.tsx'], bundle: true, write: false, jsx: 'automatic', format: 'esm',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.png': 'dataurl', '.css': 'empty' } });
  const css = await Promise.all(['theme', 'app', 'board/board', 'notes/appearance', 'notes/notes', 'components/dropdown']
    .map(name => fs.readFile(`web/src/${name}.css`, 'utf8')));
  await page.route('http://localhost/note-test', r => r.fulfill({ contentType: 'text/html', body:
    `<style>body{margin:0}${css.join('\n')}</style><main id="root"></main><script type="module" src="/note.js"></script>` }));
  await page.route('http://localhost/note.js', r => r.fulfill({ contentType: 'text/javascript', body: js.outputFiles[0]!.text }));
  // Stand in for Electron's private thumbnail protocol.
  await page.route(/^canvas-media:/, r => r.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#596775"/><path d="M0 155L100 54l65 63 44-37 111 100H0" fill="#bac8cc"/></svg>' }));
  await page.addInitScript(({ note }) => {
    localStorage.setItem('layout', localStorage.getItem('layout') ?? JSON.stringify({ version: 1, notes: [note], zones: [], assignments: {} }));
    Object.defineProperty(window, 'canvas', { value: {
      async noteChatImage(_noteId: string, imageId: string) {
        const saved: NoteItem = JSON.parse(localStorage.getItem('layout')!).notes[0];
        return { name: saved.images!.find(img => img.id === imageId)!.name, mime: 'image/png', data: new Uint8Array([1]) };
      },
      async importNoteImage(name: string, data: Uint8Array) {
        localStorage.setItem('imported', Array.from(data).join(','));
        return { id: 'ni:00000002', name, src: { kind: 'copy', file: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png' } };
      },
    } });
  }, { note: original });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://localhost/note-test');
  const note = page.getByRole('article', { name: 'Note: Feedback Notes' });
  const list = note.getByText('Keep this list');
  await expect(list).toBeVisible();
  await page.reload();
  await expect(list).toBeVisible();
  expect((await saved(page)).rows).toBeUndefined();
  const start = await position(page);
  const first = note.getByRole('button', { name: 'Open first.png' });
  await expect.poll(() => first.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);
  const near = note.getByRole('combobox', { name: 'Add text near first.png', exact: true });
  const edit = note.getByRole('textbox', { name: 'Note text' });
  await pickDropdown(near, 'right');
  await expect(edit).toBeFocused();
  await edit.fill('**Side caption**');
  await edit.press('Escape');
  const side = note.getByText('Side caption', { exact: true });
  expect((await box(side)).x).toBeGreaterThan((await box(first)).x + (await box(first)).width);
  expect((await box(side)).x - (await box(first)).x - (await box(first)).width).toBeLessThan(12);
  expect(Math.abs((await box(side)).y - (await box(first)).y)).toBeLessThan(6);
  await pickDropdown(near, 'below');
  await edit.fill('Below both');
  await edit.press('Escape');
  const below = note.getByText('Below both', { exact: true });
  expect((await box(below)).y).toBeGreaterThan((await box(first)).y + (await box(first)).height);
  await side.click();
  await edit.fill('**Edited caption**');
  await edit.press('Escape');
  await note.getByRole('checkbox').check();
  const beforeDrop = await saved(page);
  expect(beforeDrop.text).toBe('- Keep this list\n- [x] Review\n\n**Edited caption**\n\nBelow both');

  const artifacts = process.env.AGENT_CANVAS_ARTIFACTS;
  const evidence = artifacts && path.join(artifacts, process.env.CODEX_THREAD_ID ?? 'inbox/note-placement');
  if (evidence) await note.screenshot({ path: path.join(evidence, 'captions-browser-fixture.png') });

  // Finder supplies a file-bearing DataTransfer. Preview and drop on the same right-hand slot.
  const transfer = await page.evaluateHandle(base64 => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'second.png', { type: 'image/png' }));
    return data;
  }, png);
  const cell = first.locator('xpath=ancestor::*[@data-note-block][1]');
  const target = await box(cell);
  const drop = { dataTransfer: transfer, clientX: target.x + target.width - 5, clientY: target.y + 10 };
  await cell.dispatchEvent('dragover', drop);
  await expect(note.getByText('Drop right', { exact: false })).toBeVisible();
  await cell.dispatchEvent('drop', drop);
  const second = note.getByRole('button', { name: 'Open second.png' });
  await expect(second).toBeVisible();
  expect((await box(second)).y).toBe((await box(first)).y);
  expect((await box(second)).x).toBeGreaterThan((await box(first)).x);
  expect(await page.evaluate(() => localStorage.getItem('imported'))).toBe(Array.from(Buffer.from(png, 'base64')).join(','));
  await expect(page.locator('.board-image')).toHaveCount(0);

  // Real mouse input exercises Chromium's native dragstart/dragover/drop sequence.
  const source = await box(second);
  const dest = await box(first);
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(dest.x + 12, dest.y + 16, { steps: 12 });
  await page.mouse.move(dest.x + 11, dest.y + 16);
  await expect(note.getByText('Drop left', { exact: false })).toBeVisible();
  expect(await position(page)).toEqual(start);
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).images?.[0]?.name).toBe('second.png');
  expect((await box(second)).x).toBeLessThan((await box(first)).x);
  expect((await box(second)).y).toBe((await box(first)).y);
  await expect(note.getByText('Edited caption')).toBeVisible();
  expect(await position(page)).toEqual(start);

  const dragHandle = async (loc: Locator, dx: number) => {
    await loc.hover();
    const grip = await box(loc);
    const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 8 });
    await page.mouse.up();
  };
  const size = note.getByRole('slider', { name: 'Resize first.png' });
  await size.focus();
  await dragHandle(size, -24);
  await expect(size).toHaveAttribute('aria-valuenow', '96');
  const corner = note.locator('.bn-resize');
  await dragHandle(corner, -192);
  await expect(note.getByText('Paired blocks stack at this width.')).toBeVisible();
  expect((await box(first)).y).toBeGreaterThan((await box(second)).y + (await box(second)).height);
  expect((await box(first)).x).toBe((await box(second)).x);
  expect(await position(page)).toEqual(start);
  if (evidence) await note.screenshot({ path: path.join(evidence, 'stacked-browser-fixture.png') });
  const narrow = await saved(page);
  expect(narrow).toMatchObject({ width: 194, fixedSize: true, text: beforeDrop.text, place: original.place });
  expect(narrow.images?.find(i => i.id === original.images![0]!.id)).toEqual({ ...original.images![0], displayWidth: 96 });
  await page.reload();
  await expect(size).toHaveAttribute('aria-valuenow', '96');
  await expect(note.getByRole('checkbox')).toBeChecked();
  expect(await saved(page)).toEqual(narrow);
  await dragHandle(corner, 192);
  await expect(note.getByText('Paired blocks stack at this width.')).toBeHidden();
  expect((await box(second)).y).toBe((await box(first)).y);
  expect(await position(page)).toEqual(start);
  // A header drag still sends the note's complete Markdown and ordered attachments.
  const grip = await box(note.locator('.bn-title'));
  const message = page.getByRole('textbox', { name: 'Message' });
  const composer = await box(message);
  await page.mouse.move(grip.x + 8, grip.y + 8);
  await page.mouse.down();
  await page.mouse.move(composer.x + 12, composer.y + 12, { steps: 12 });
  await page.mouse.up();
  await expect(message).toHaveValue('Feedback Notes\n\n' + beforeDrop.text);
  await expect(page.locator('.composer')).toHaveAttribute('data-files', 'second.png,first.png');
  expect(errors).toEqual([]);
});
