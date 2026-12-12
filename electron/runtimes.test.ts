import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nativeRuntimes } from './runtimes.ts';
import { compareRuntimeVersions } from './runtimeReleases.ts';

let root: string;
let file: string;
let terminal: string | null;
let busy: boolean;
const opened = vi.fn(async (_app: string) => '');
const canvasUpdates = vi.fn(async () => 'Canvas update started.');
const canvasRelease = vi.fn<() => Promise<string | null>>();
const lookup = vi.fn<(url: string) => Promise<string>>();
const service = () => nativeRuntimes({
  executable: async (_provider, scope) => scope === 'canvas' ? file : terminal,
  env: { PATH: '/usr/bin:/bin', FIXTURE_ROOT: root }, busy: () => busy,
  openChatGPT: opened, canvasUpdates, canvasRelease, lookup, home: root,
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
  opened.mockClear(); canvasUpdates.mockClear(); canvasRelease.mockReset().mockResolvedValue(null);
  lookup.mockReset().mockRejectedValue(new Error('Fixture feed offline'));
});
afterEach(async () => rm(root, { recursive: true, force: true }));

async function brewFixture(kind: 'cask' | 'formula', pinned = false, updater?: string) {
  const folder = kind === 'cask' ? 'Caskroom' : 'Cellar';
  const info = kind === 'cask' ? { casks: [{ token: 'codex', tap: 'homebrew/cask', installed: '1.0.0', pinned }] }
    : { formulae: [{ name: 'codex', tap: 'homebrew/core', installed: [{ version: '1.0.0' }], pinned }] };
  const binary = await program(folder + '/codex/1.0.0/bin/codex', version);
  file = path.join(root, 'bin/codex');
  const receipt = path.join(root, 'receipt.json');
  await writeFile(receipt, JSON.stringify(info));
  await writeFile(path.join(root, 'next-receipt.json'), JSON.stringify(info).replace('1.0.0', '1.1.0'));
  await program(folder + '/codex/1.1.0/bin/codex', version);
  const moveToRelease = [
    '[ "$HOMEBREW_AUTO_UPDATE_SECS" = 0 ] && [ "$HOMEBREW_API_AUTO_UPDATE_SECS" = 0 ] || exit 4',
    upgrade,
    'ln -sf "$FIXTURE_ROOT/' + folder + '/codex/1.1.0/bin/codex" "$FIXTURE_ROOT/bin/codex"',
    'cp "$FIXTURE_ROOT/next-receipt.json" "$FIXTURE_ROOT/receipt.json"',
  ].join('\n');
  await program('bin/brew', 'case "$*" in\n"info --json=v2 --' + kind + ' codex") cat "$FIXTURE_ROOT/receipt.json";;\n' +
    '"upgrade --' + kind + ' codex") ' + (updater ?? moveToRelease) + ';;\n*) exit 3;;\nesac');
  await symlink(binary, file);
  lookup.mockResolvedValue(JSON.stringify(kind === 'cask' ? { token: 'codex', version: '1.1.0' } : { name: 'codex', versions: { stable: '1.1.0' }, revision: 0 }));
}

it.each(['cask', 'formula'] as const)('checks the live %s catalog before offering the owning brew upgrade', async kind => {
  await brewFixture(kind);
  const api = service();
  expect((await api.list())[0]).toMatchObject({ availability: { state: 'available', target: '1.1.0' }, action: 'update' });
  expect(lookup).toHaveBeenCalledWith('https://formulae.brew.sh/api/' + kind + '/codex.json');
  await expect(readFile(path.join(root, 'invocation'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(api.update('codex', 'canvas', file, 'Homebrew', '1.1.0')).resolves.toBe('Installed version 1.1.0.');
  expect((await api.list())[0]).toMatchObject({ version: '1.1.0', availability: { state: 'current' }, action: null });
  expect((await readFile(path.join(root, 'invocation'), 'utf8')).trim().split('\n')).toEqual(['upgrade', '--' + kind, 'codex']);
});

it('keeps pinned packages pinned and does not trust stale metadata after a failed check', async () => {
  await brewFixture('cask', true);
  expect((await service().list())[0]).toMatchObject({ availability: { state: 'pinned' }, action: null });
  expect(lookup).not.toHaveBeenCalled();
  await expect(service().update('codex', 'canvas', file, 'Homebrew', '1.1.0')).rejects.toThrow('Pinned');
});

it('recognizes a formula revision and refuses unchanged installations after a known upgrade', async () => {
  await brewFixture('formula', false, 'exit 0');
  lookup.mockResolvedValue(JSON.stringify({ name: 'codex', versions: { stable: '1.0.0' }, revision: 2 }));
  const api = service();
  expect((await api.list())[0]?.availability).toEqual({ state: 'available', target: '1.0.0_2' });
  await expect(api.update('codex', 'canvas', file, 'Homebrew', '1.0.0_2')).rejects.toThrow('did not reach 1.0.0_2');
  lookup.mockRejectedValue(new Error('Offline'));
  expect((await api.list())[0]).toMatchObject({ availability: { state: 'unknown', reason: 'Offline' }, action: null });
});

it('checks the configured Claude channel without installing, rechecks the target at click time and rereads the binary', async () => {
  file = await program('Canvas/sdk/claude', version);
  terminal = await program('.local/share/claude/versions/1.0.0', 'case "$1" in\n--version) ' + version +
    ';;\ndoctor) echo "Auto-update channel: stable";;\nupdate) ' + upgrade + ';;\n*) exit 2;;\nesac');
  lookup.mockResolvedValue('1.0.0\n');
  const api = service();
  const claude = async () => (await api.list()).filter(r => r.provider === 'claude');
  expect((await claude()).map(r => r.availability.state)).toEqual(['current', 'current']);
  expect(lookup).toHaveBeenCalledWith('https://downloads.claude.ai/claude-code-releases/stable');
  await expect(api.update('claude', 'terminal', terminal, 'Claude native installer', '1.0.0')).resolves.toBe('No update available.');
  await expect(readFile(path.join(root, 'invocation'))).rejects.toMatchObject({ code: 'ENOENT' });
  lookup.mockResolvedValue('1.1.0');
  await expect(api.update('claude', 'terminal', terminal, 'Claude native installer', '1.0.1')).rejects.toThrow('changed');
  busy = true;
  await expect(api.update('claude', 'terminal', terminal, 'Claude native installer', '1.1.0')).rejects.toThrow('active session');
  busy = false;
  const run = api.update('claude', 'terminal', terminal, 'Claude native installer', '1.1.0');
  await expect(api.update('claude', 'terminal', terminal, 'Claude native installer', '1.1.0')).rejects.toThrow('in progress');
  await expect(run).resolves.toBe('Installed version 1.1.0.');
  expect((await claude())[1]).toMatchObject({ version: '1.1.0', availability: { state: 'current' }, action: null });
});

it('treats a Claude version floor, an unavailable feed and a failed updater independently', async () => {
  terminal = file = await program('.local/share/claude/versions/1.0.0', 'case "$1" in\n--version) ' + version +
    ';;\ndoctor) echo "Auto-update channel: latest";;\nupdate) echo "Fixture refused update" >&2; exit 7;;\nesac');
  // A different SDK makes the terminal row visible.
  file = await program('Canvas/sdk/claude', version);
  const api = service();
  const row = async () => (await api.list()).find(r => r.provider === 'claude' && r.scope === 'terminal');
  expect(await row()).toMatchObject({ action: null, availability: { state: 'unknown' } });
  lookup.mockResolvedValue('1.1.0');
  await mkdir(path.join(root, '.claude'));
  const settings = path.join(root, '.claude/settings.json');
  await writeFile(settings, '{"minimumVersion":"2.0.0"}');
  expect(await row()).toMatchObject({ action: null, availability: { state: 'pinned' } });
  await rm(settings);
  await expect(api.update('claude', 'terminal', terminal, 'Claude native installer', '1.1.0')).rejects.toThrow('Fixture refused update');
});

it('reads the owning npm registry and installs the checked prerelease tag version', async () => {
  const binary = await program('lib/node_modules/@openai/codex/bin/codex.js', version);
  await program('bin/npm', 'case "$1" in\nconfig) echo latest;;\nview) echo \'{"alpha":"1.0.0-alpha.12","latest":"1.2.0"}\';;\ninstall) printf "%s" "$*" > "$FIXTURE_ROOT/invocation"; echo 1.0.0-alpha.12 > "$FIXTURE_ROOT/version";;\nesac');
  file = path.join(root, 'bin/codex');
  await symlink(binary, file);
  await writeFile(path.join(root, 'version'), '1.0.0-alpha.2');
  const api = service();
  expect((await api.list())[0]?.availability).toEqual({ state: 'available', target: '1.0.0-alpha.12' });
  await api.update('codex', 'canvas', file, 'npm', '1.0.0-alpha.12');
  expect(await readFile(path.join(root, 'invocation'), 'utf8')).toBe('install --global --prefix ' + root + ' @openai/codex@1.0.0-alpha.12');
  expect(compareRuntimeVersions('1.0.0', '1.0.0-beta.2')).toBeGreaterThan(0);
  expect(compareRuntimeVersions('1.0.0-alpha.2', '1.0.0-alpha.2.1')).toBeLessThan(0);
});

it('checks the Canvas release without starting it and hands a ChatGPT host check to the owning app', async () => {
  file = await program('ChatGPT.app/Contents/Resources/codex-cli/bin/codex', version);
  const api = service();
  canvasRelease.mockResolvedValue('0.5.0');
  const rows = await api.list();
  expect(rows[0]).toMatchObject({ manager: 'Bundled with ChatGPT', availability: { state: 'managed' }, action: 'chatgpt' });
  expect(rows[1]).toMatchObject({ manager: 'Bundled with Agent canvas', availability: { state: 'available', target: '0.5.0' }, action: 'canvas' });
  expect(opened).not.toHaveBeenCalled();
  expect(canvasUpdates).not.toHaveBeenCalled();
  await expect(api.update('codex', 'canvas', '/old', 'Bundled with ChatGPT', null)).rejects.toThrow('changed');
  await expect(api.update('codex', 'canvas', file, 'Bundled with ChatGPT', null)).resolves.toContain('ChatGPT menu');
  expect(opened).toHaveBeenCalledExactlyOnceWith(path.join(root, 'ChatGPT.app'));
  await api.update('claude', 'canvas', file, 'Bundled with Agent canvas', '0.5.0');
  expect(canvasUpdates).toHaveBeenCalledOnce();
  canvasRelease.mockRejectedValue(new Error('Checkout missing'));
  expect((await api.list())[1]).toMatchObject({ action: null, availability: { state: 'unknown', reason: 'Checkout missing' } });
});

it('gives missing and unsupported executables an unconfirmed status', async () => {
  file = await program('other/codex', version);
  expect((await service().list())[0]).toMatchObject({ version: '1.0.0', action: null, availability: { state: 'unknown' } });
  await rm(file);
  expect((await service().list())[0]).toMatchObject({ version: null, action: null, availability: { state: 'unknown' } });
});
