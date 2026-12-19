import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatFile } from './chatFiles.ts';
import type { ChatState } from '../shared/chat.ts';
import { chatFileLink } from '../shared/chatFiles.ts';

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat files ')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

function setup(file: string) {
  const item = { kind: 'assistant', id: 'reply', text: `[Download](<${file}>)`, streaming: false, at: 10 } as const;
  const state = { items: [item] } as unknown as ChatState;
  const host = {
    state: (id: string) => id === 'codex:session' ? state : null,
    artifacts: path.join(dir, 'artifacts'), downloads: dir, reveal: vi.fn(), open: vi.fn(async () => ''),
    choose: vi.fn(async (suggested: string): Promise<string | null> => suggested),
  };
  return { host, state, run: (action: string, source = file, id = 'codex:session') => chatFile(host, id, 'reply', source, action) };
}

it('recognises deliveries while leaving code citations, anchors and invalid targets alone', () => {
  expect(chatFileLink('file:///tmp/round%20(1).zip', 'zip')).toBe('/tmp/round (1).zip');
  expect(chatFileLink('</tmp/100% (draft).zip>', 'ZIP')).toBe('/tmp/100% (draft).zip');
  expect(chatFileLink('/tmp/example.ts', 'Download example')).toBe('/tmp/example.ts');
  expect(chatFileLink('/tmp/.agent-canvas/artifacts/session/example.dat', 'Result')).toBeNull();
  expect(chatFileLink('/tmp/.agent-canvas/artifacts/session/example.dat', 'Download result')).toBe('/tmp/.agent-canvas/artifacts/session/example.dat');
  for (const target of ['https://example.org/a.zip', 'file://host/a.zip', '//host/a.zip', '/tmp/../a.zip', 'file:///tmp/%2e%2e/a.zip',
    '/tmp/unsafe%00.zip', '/tmp/a.html:42', '/tmp/a.html#L3', 'app.ts', '/project/src/app.ts', '/project/server/artifacts/store.ts', '/project/README.md', '/tmp/foo.zip/']) {
    expect(chatFileLink(target, 'See here')).toBeNull();
  }
});

it('requires the exact completed assistant link in the open session and returns metadata only', async () => {
  const file = path.join(dir, 'a.zip');
  await fs.writeFile(file, 'abc');
  const { run, state, host } = setup(file);
  expect(await run('info')).toEqual({ status: 'available', size: 3 });
  expect(await run('save', file, 'other')).toEqual({ status: 'missing' });
  expect(await run('save', file + '.unrelated')).toEqual({ status: 'missing' });
  expect(await run('open')).toEqual({ status: 'error' });
  expect(host.open).not.toHaveBeenCalled();
  Object.assign(state.items[0]!, { streaming: true });
  expect(await run('save')).toEqual({ status: 'missing' });
  Object.assign(state.items[0]!, { kind: 'user', streaming: false });
  expect(await run('save')).toEqual({ status: 'missing' });
  expect(host.choose).not.toHaveBeenCalled();
});

it('rejects folders, missing files, symlinks and other sessions or internal artifacts', async () => {
  for (const name of ['artifacts/other/file.zip', 'artifacts/session/.canvas/index.json', 'file.zip']) {
    const file = path.join(dir, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'abc');
    if (name === 'file.zip') await fs.symlink(file, file + '.link');
    const { run, host } = setup(name === 'file.zip' ? file + '.link' : file);
    expect(await run('save')).toEqual({ status: 'missing' });
    expect(host.choose).not.toHaveBeenCalled();
  }
  for (const file of [dir, path.join(dir, 'missing.zip')]) expect(await setup(file).run('save')).toEqual({ status: 'missing' });
});

it('cancels cleanly, protects the source and aliases, and never overwrites another file', async () => {
  const file = path.join(dir, 'report 1.zip');
  const alias = path.join(dir, 'alias');
  const taken = path.join(dir, 'report 1 (2).zip');
  await fs.writeFile(file, 'original');
  await fs.link(file, alias);
  await fs.writeFile(taken, 'existing');
  const { run, host } = setup(file);
  for (const [dest, status] of [[null, 'cancelled'], [file, 'same'], [alias, 'same'], [taken, 'exists']] as const) {
    host.choose.mockResolvedValueOnce(dest);
    expect(await run('save')).toEqual({ status });
  }
  expect(host.choose).toHaveBeenCalledWith(path.join(dir, 'report 1 (3).zip'));
  host.choose.mockRejectedValueOnce(new Error('dialog failed'));
  expect(await run('save')).toEqual({ status: 'error' });
  expect(await fs.readFile(file, 'utf8')).toBe('original');
  expect(await fs.readFile(taken, 'utf8')).toBe('existing');
  expect((await fs.readdir(dir)).length).toBe(3);
});

it('streams a binary larger than the attachment limit into a new non-executable file', async () => {
  const file = path.join(dir, 'large.bin');
  await fs.writeFile(file, Buffer.from([255, 0, 128]), { mode: 0o700 });
  await fs.truncate(file, 52 * 1024 * 1024);
  await fs.appendFile(file, Buffer.from([127, 1]));
  const { run } = setup(file);
  expect(await run('save')).toEqual({ status: 'saved' });
  const dest = await fs.open(path.join(dir, 'large (2).bin'));
  try {
    const { mode, size } = await dest.stat();
    expect(mode & 0o111).toBe(0);
    expect(size).toBe(52 * 1024 * 1024 + 2);
    expect((await dest.read(Buffer.alloc(3), 0, 3, 0)).buffer).toEqual(Buffer.from([255, 0, 128]));
    expect((await dest.read(Buffer.alloc(2), 0, 2, size - 2)).buffer).toEqual(Buffer.from([127, 1]));
  } finally { await dest.close(); }
});

it('refuses metadata and actions for routine links even when a previous turn delivered the file', async () => {
  const file = path.join(dir, 'artifacts/inbox/check/report.md');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, 'internal');
  const { run, state, host } = setup(file);
  const text = `[Full private verification report](<${file}>)`;
  Object.assign(state.items[0]!, { text });
  state.items.unshift({ kind: 'user', id: 'request', text: 'Please send report.md', at: 1, images: [] });
  expect(await run('info')).toEqual({ status: 'available', size: 8 });
  state.items.push({ kind: 'user', id: 'next', text: 'Check again', at: 12, images: [] },
    { kind: 'assistant', id: 'routine', text, at: 13, streaming: false });
  for (const action of ['info', 'save', 'open', 'reveal'])
    expect(await chatFile(host, 'codex:session', 'routine', file, action)).toEqual({ status: 'missing' });
  expect(host.choose).not.toHaveBeenCalled();
  expect(host.open).not.toHaveBeenCalled();
  expect(host.reveal).not.toHaveBeenCalled();
  expect(await run('info')).toEqual({ status: 'available', size: 8 });
});
