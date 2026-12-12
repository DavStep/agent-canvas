import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nativeRuntimes } from './runtimes.ts';

let root: string;
let file: string;
let terminal: string | null;
let busy: boolean;
let opened = vi.fn(async (_app: string) => '');
let canvasUpdates = vi.fn(async () => 'Canvas update started.');
const service = () => nativeRuntimes({
  executable: async (_provider, scope) => scope === 'canvas' ? file : terminal,
  env: { PATH: '/usr/bin:/bin', FIXTURE_ROOT: root }, busy: () => busy,
  openChatGPT: opened, canvasUpdates, home: root,
});
async function program(rel: string, body: string) {
  const target = path.join(root, rel);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, '#!/bin/sh\n' + body, { mode: 0o700 });
  return target;
}
const version = 'cat "$FIXTURE_ROOT/version"';
const upgrade = 'printf "%s\\n" "$@" > "$FIXTURE_ROOT/invocation"\necho 1.1.0 > "$FIXTURE_ROOT/version"';
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'runtime-check-')));
  await writeFile(path.join(root, 'version'), '1.0.0');
  terminal = null; busy = false;
  opened.mockClear(); canvasUpdates.mockClear();
});
afterEach(async () => rm(root, { recursive: true, force: true }));

it.each(['brew', 'npm'] as const)('runs only the owning %s installation and rereads its version', async manager => {
  const binary = await program(manager === 'brew' ? 'Caskroom/codex/1.0/bin/codex' : 'lib/node_modules/@openai/codex/bin/codex.js', version);
  await program('bin/' + manager, upgrade);
  file = path.join(root, 'bin/codex');
  await symlink(binary, file);
  terminal = file;
  const api = service();
  expect((await api.list()).filter(r => r.provider === 'codex')).toEqual([
    { provider: 'codex', scope: 'canvas', path: file, version: '1.0.0', manager: manager === 'brew' ? 'Homebrew' : 'npm', action: 'update' },
  ]);
  expect(await api.update('codex', 'canvas', file, manager === 'brew' ? 'Homebrew' : 'npm')).toBe('Installed version 1.1.0.');
  expect((await readFile(path.join(root, 'invocation'), 'utf8')).trim().split('\n')).toEqual(manager === 'brew'
    ? ['upgrade', '--cask', 'codex'] : ['install', '--global', '--prefix', root, '@openai/codex@latest']);
});

it('updates standalone Claude with its native installer and routes the SDK through Canvas', async () => {
  file = await program('Canvas/sdk/claude', version);
  terminal = await program('.local/share/claude/versions/1.0.0', 'if [ "$1" = --version ]; then ' + version + '; else\n' + upgrade + '\nfi');
  const api = service();
  expect((await api.list()).filter(r => r.provider === 'claude').map(r => r.action)).toEqual(['canvas', 'update']);
  expect(await api.update('claude', 'terminal', terminal, 'Claude native installer')).toBe('Installed version 1.1.0.');
  expect(await readFile(path.join(root, 'invocation'), 'utf8')).toBe('update\n');
  expect(await api.update('claude', 'canvas', file, 'Bundled with Agent canvas')).toBe('Canvas update started.');
  expect(canvasUpdates).toHaveBeenCalledOnce();
});

it('hands bundled Codex to the correct app, rejects concurrent, stale and busy requests', async () => {
  file = await program('ChatGPT.app/Contents/Resources/codex-cli/bin/codex', version);
  const api = service();
  busy = true;
  await expect(api.update('codex', 'canvas', file, 'Bundled with ChatGPT')).rejects.toThrow('active session');
  busy = false;
  await expect(api.update('codex', 'canvas', '/old/path', 'Bundled with ChatGPT')).rejects.toThrow('changed');
  await expect(api.update('codex', 'canvas', file, 'Homebrew')).rejects.toThrow('changed');
  const first = api.update('codex', 'canvas', file, 'Bundled with ChatGPT');
  await expect(api.update('codex', 'canvas', file, 'Bundled with ChatGPT')).rejects.toThrow('in progress');
  await expect(first).resolves.toContain('ChatGPT menu');
  expect(opened).toHaveBeenCalledExactlyOnceWith(path.join(root, 'ChatGPT.app'));
});

it('reports failed, unverified, unchanged, absent and unmanaged installations truthfully', async () => {
  file = await program('Caskroom/codex/1/bin/codex', version);
  const api = service();
  await expect(api.update('codex', 'canvas', file, 'Homebrew · updater unavailable')).rejects.toThrow('no supported updater');
  await program('bin/brew', 'echo "fixture failed" >&2; exit 7');
  await expect(api.update('codex', 'canvas', file, 'Homebrew')).rejects.toThrow('fixture failed');
  await program('bin/brew', 'exit 0');
  await expect(api.update('codex', 'canvas', file, 'Homebrew')).resolves.toContain('remains 1.0.0');
  await program('bin/brew', 'echo unknown > "$FIXTURE_ROOT/version"');
  await expect(api.update('codex', 'canvas', file, 'Homebrew')).rejects.toThrow('could not be verified');
  file = await program('custom/codex', version);
  await expect(api.update('codex', 'canvas', file, 'No supported updater')).rejects.toThrow('no supported updater');
  file = path.join(root, 'removed');
  expect((await api.list())[0]).toMatchObject({ version: null, action: null, manager: 'Executable unavailable' });
});
