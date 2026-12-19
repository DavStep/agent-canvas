import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withFiles } from '../shared/attachments.ts';
import type { ChatState } from '../shared/chat.ts';
import { chatFile } from './chatFiles.ts';
import { serveChatMedia } from './chatMedia.ts';

let dir: string, clip: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sent media '));
  clip = path.join(dir, 'Clip 1 (final).mp4');
  await fs.writeFile(clip, '0123456789');
});
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

function setup(file = clip) {
  const text = withFiles('codex', 'Review it', [{ name: 'clip.mp4', path: file }]);
  const current: ChatState = { sessionId: 'chat', provider: 'codex', owner: 'here', title: 'Video', cwd: dir,
    items: [{ id: 'sent', kind: 'user', text, images: [], at: 0 }], hasOlder: false, turn: 'idle',
    model: null, models: [], mode: 'default', modes: [], banner: null };
  const state = (id: string) => id === 'chat' ? current : null;
  const host = { state, artifacts: path.join(dir, 'artifacts'), downloads: dir,
    choose: vi.fn(), reveal: vi.fn(), open: vi.fn(async () => '') };
  const action = (kind: string, source = file, id = 'sent') => chatFile(host, 'chat', id, source, kind);
  const serve = (range = '', src = file, method = 'GET', session = 'chat') =>
    serveChatMedia(new Request('canvas-media://item/?' + new URLSearchParams({ session, src }),
      { method, headers: range ? { Range: range } : {} }), state, vi.fn());
  return { serve, action, host };
}

it('serves actual bytes for native seeks, including suffix, open and unsatisfiable ranges', async () => {
  const { serve } = setup();
  const head = await serve('', clip, 'HEAD');
  expect(head.headers.get('content-length')).toBe('10');
  expect(head.headers.get('accept-ranges')).toBe('bytes');
  expect(head.headers.get('content-type')).toBe('video/mp4');
  expect(head.body).toBeNull();
  expect(await (await serve()).text()).toBe('0123456789');
  for (const [range, bytes, span] of [['2-5', '2345', '2-5'], ['6-', '6789', '6-9'], ['-2', '89', '8-9'], ['7-99', '789', '7-9']] as const) {
    const r = await serve('bytes=' + range);
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes ' + span + '/10');
    expect(r.headers.get('content-length')).toBe(String(bytes.length));
    expect(await r.text()).toBe(bytes);
  }
  for (const invalid of ['10-', '4-2', '-', '-0', '0-1,3-4']) {
    const r = await serve('bytes=' + invalid);
    expect(r.status).toBe(416);
    expect(r.headers.get('content-range')).toBe('bytes */10');
  }
});

it('confines native video actions to the exact sent attachment and an open session', async () => {
  const { serve, action, host } = setup();
  const other = path.join(dir, 'other.mp4');
  await fs.copyFile(clip, other);
  expect((await serve('', other)).status).toBe(404);
  expect((await serve('', clip, 'GET', 'closed')).status).toBe(404);
  expect((await serve('', clip, 'POST')).status).toBe(404);
  expect(await action('open', other)).toEqual({ status: 'missing' });
  expect(await action('open', clip, 'worker')).toEqual({ status: 'missing' });
  expect(await action('save')).toEqual({ status: 'missing' });
  expect(host.choose).not.toHaveBeenCalled();
  expect(host.open).not.toHaveBeenCalled();
  expect(await action('open')).toEqual({ status: 'opened' });
  expect(host.open).toHaveBeenCalledWith(await fs.realpath(clip));
  await fs.chmod(clip, 0o700);
  expect(await action('open')).toEqual({ status: 'error' });
  await fs.unlink(clip);
  expect(await action('info')).toEqual({ status: 'missing' });
  await fs.symlink(other, clip);
  expect((await serve()).status).toBe(404);
  expect(await action('open')).toEqual({ status: 'missing' });
  expect(host.open).toHaveBeenCalledTimes(1);
  const disguised = path.join(dir, 'video.mp4#.command');
  await fs.writeFile(disguised, 'test');
  expect(await setup(disguised).action('open')).toEqual({ status: 'missing' });
});

it('flags a fast-start movie with an intact index but an incomplete data box', async () => {
  const { action, host } = setup();
  const header = Buffer.from('0000000866747970000000086d6f6f760000000c6d646174', 'hex');
  await fs.writeFile(clip, header);
  expect(await action('info')).toEqual({ status: 'available', size: 24, incomplete: true });
  await fs.appendFile(clip, '1234');
  expect(await action('info')).toEqual({ status: 'available', size: 28 });
  expect(host.open).not.toHaveBeenCalled();
});
