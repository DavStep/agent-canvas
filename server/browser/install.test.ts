import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BrowserInstaller, CATALOG, CHROMIUM_VERSION, DOWNLOAD_HOSTS, PLAYWRIGHT_VERSION, REVISIONS, type InstallProgress, type PinnedFile } from './install.ts';

const require = createRequire(import.meta.url);

let dir = '';
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'acb-install-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const payload = Buffer.alloc(1_300_000, 7);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const pinned = (over: Partial<PinnedFile> = {}): PinnedFile => ({
  part: 'chromium', dir: 'chromium_headless_shell-1', url: 'https://cdn.playwright.dev/builds/x/shell.zip',
  sha256: sha(payload), bytes: payload.length, executable: 'shell/chrome-headless-shell', ...over,
});

/** A fetch that serves `body` in pieces and says where it ended up. */
const serving = (body: Buffer, o: { status?: number; finalUrl?: string; calls?: string[] } = {}): typeof fetch =>
  (async (input: unknown) => {
    o.calls?.push(String(input));
    const status = o.status ?? 200;
    async function* pieces() { for (let at = 0; at < body.length; at += 300_000) yield new Uint8Array(body.subarray(at, at + 300_000)); }
    return { ok: status >= 200 && status < 300, status, url: o.finalUrl ?? String(input), body: pieces() };
  }) as unknown as typeof fetch;

/** Stands in for ditto: "unpacks" the program the pinned file names. */
const unzip = (executable: string, seen: string[] = []) => async (zip: string, into: string): Promise<void> => {
  seen.push(zip);
  await fs.mkdir(path.dirname(path.join(into, executable)), { recursive: true });
  await fs.writeFile(path.join(into, executable), '#!/bin/sh\n');
};

describe('the pinned catalog', () => {
  it('names the builds the bundled playwright-core drives', () => {
    const pkg = JSON.parse(readFileSync(require.resolve('playwright-core/package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe(PLAYWRIGHT_VERSION);
    // The app's own dependency is pinned exactly, so an update cannot move the builds silently.
    const own = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(own.dependencies['playwright-core']).toBe(PLAYWRIGHT_VERSION);

    const browsers = (JSON.parse(readFileSync(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json'), 'utf8')) as { browsers: { name: string; revision: string; browserVersion?: string }[] }).browsers;
    const shell = browsers.find((b) => b.name === 'chromium-headless-shell')!;
    expect(shell.revision).toBe(REVISIONS['chromium-headless-shell']);
    expect(shell.browserVersion).toBe(CHROMIUM_VERSION);
    expect(browsers.find((b) => b.name === 'ffmpeg')!.revision).toBe(REVISIONS.ffmpeg);
  });

  it('pins every file to a checksum, a size and Playwright\'s CDN', () => {
    for (const [platform, files] of Object.entries(CATALOG)) {
      expect(files.map((f) => f.part).sort(), platform).toEqual(['chromium', 'ffmpeg']);
      for (const f of files) {
        expect(f.sha256, f.url).toMatch(/^[0-9a-f]{64}$/);
        expect(f.bytes).toBeGreaterThan(1_000_000);
        expect(new URL(f.url).protocol).toBe('https:');
        expect(DOWNLOAD_HOSTS).toContain(new URL(f.url).hostname);
        expect(f.dir).toMatch(/^(chromium_headless_shell-1255|ffmpeg-1013)$/);
      }
    }
    // What the tool's description and the docs say: about 106 MB to download on Apple silicon.
    const arm = CATALOG['darwin-arm64']!.find((f) => f.part === 'chromium')!;
    expect(Math.round(arm.bytes / 1_000_000)).toBe(106);
  });
});

describe('BrowserInstaller', () => {
  it('downloads, checks and unpacks a pinned file once, telling its progress', async () => {
    const calls: string[] = [];
    const zips: string[] = [];
    const f = pinned();
    const installer = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload, { calls }), unzip: unzip(f.executable, zips) });
    const progress: (InstallProgress | null)[] = [];
    installer.onProgress((p) => progress.push(p));
    expect(await installer.installed('chromium')).toBeNull();
    expect(installer.bytes(['chromium'])).toBe(payload.length);

    const [a, b] = await Promise.all([installer.ensure('chromium'), installer.ensure('chromium')]);
    const exe = path.join(dir, f.dir, f.executable);
    expect(a).toBe(exe);
    expect(b).toBe(exe);
    expect(calls).toEqual([f.url]);                       // two callers, one download
    expect(await installer.installed('chromium')).toBe(exe);
    expect((await fs.stat(exe)).mode & 0o111).not.toBe(0);
    expect(await fs.readdir(dir)).toEqual([f.dir]);         // the archive is gone
    expect(zips[0]).toBe(path.join(dir, `${f.dir}.zip.part`));
    const told = progress.filter((p): p is InstallProgress => p !== null);
    expect(told.at(-1)).toEqual({ part: 'chromium', received: payload.length, total: payload.length });
    expect(told.every((p, i) => i === 0 || p.received > told[i - 1]!.received)).toBe(true);
    expect(progress.at(-1)).toBeNull();
    expect(installer.busy()).toBe(false);

    // There already: nothing is fetched again.
    await installer.ensure('chromium');
    expect(calls).toHaveLength(1);
  });

  it('deletes a download that does not match its checksum and unpacks nothing', async () => {
    const zips: string[] = [];
    const tampered = Buffer.from(payload);
    tampered[100] = 8;
    const f = pinned();
    const installer = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(tampered), unzip: unzip(f.executable, zips) });
    await expect(installer.ensure('chromium')).rejects.toThrow(/does not match its pinned checksum/);
    expect(zips).toEqual([]);
    expect(await fs.readdir(dir)).toEqual([]);
    expect(await installer.installed('chromium')).toBeNull();
  });

  it('stops a download that is larger or smaller than pinned', async () => {
    const f = pinned();
    const big = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(Buffer.concat([payload, Buffer.alloc(10)])), unzip: unzip(f.executable) });
    await expect(big.ensure('chromium')).rejects.toThrow(/larger than the pinned/);
    const small = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload.subarray(0, 1000)), unzip: unzip(f.executable) });
    await expect(small.ensure('chromium')).rejects.toThrow(/does not match its pinned checksum/);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it('refuses a download redirected off the hosts the browser comes from, and a failed one', async () => {
    const f = pinned();
    const zips: string[] = [];
    const away = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload, { finalUrl: 'https://mirror.example.net/shell.zip' }), unzip: unzip(f.executable, zips) });
    await expect(away.ensure('chromium')).rejects.toThrow(/redirected to mirror\.example\.net/);
    const failed = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload, { status: 404 }), unzip: unzip(f.executable, zips) });
    await expect(failed.ensure('chromium')).rejects.toThrow(/download failed \(404/);
    expect(zips).toEqual([]);
    // Google's storage is where Playwright's CDN sends Chrome for Testing builds.
    const google = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload, { finalUrl: 'https://storage.googleapis.com/chrome-for-testing-public/shell.zip' }), unzip: unzip(f.executable) });
    await expect(google.ensure('chromium')).resolves.toContain(f.executable);
  });

  it('fetches nothing where it may not (the demo)', async () => {
    const calls: string[] = [];
    const f = pinned();
    const installer = new BrowserInstaller({ dir, canDownload: false, files: [f], fetch: serving(payload, { calls }), unzip: unzip(f.executable) });
    await expect(installer.ensure('chromium')).rejects.toThrow(/downloads nothing/);
    expect(calls).toEqual([]);
  });

  it('starts an interrupted install again, and an archive without the program is an error', async () => {
    const f = pinned();
    // A folder with the program but no completion marker: an install that was cut off.
    await fs.mkdir(path.join(dir, f.dir, 'shell'), { recursive: true });
    await fs.writeFile(path.join(dir, f.dir, f.executable), 'half');
    const calls: string[] = [];
    const installer = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload, { calls }), unzip: unzip(f.executable) });
    expect(await installer.installed('chromium')).toBeNull();
    await installer.ensure('chromium');
    expect(calls).toHaveLength(1);
    expect(await fs.readFile(path.join(dir, f.dir, f.executable), 'utf8')).toBe('#!/bin/sh\n');

    await installer.remove();
    expect(await installer.installed('chromium')).toBeNull();
    const empty = new BrowserInstaller({ dir, canDownload: true, files: [f], fetch: serving(payload), unzip: async () => {} });
    await expect(empty.ensure('chromium')).rejects.toThrow(/did not hold/);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it('says so on a platform with no pinned build', async () => {
    const installer = new BrowserInstaller({ dir, canDownload: true, files: [] });
    expect(installer.supported()).toBe(false);
    await expect(installer.ensure('chromium')).rejects.toThrow(/not available on this platform/);
  });
});
