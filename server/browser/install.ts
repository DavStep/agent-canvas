// The agent's browser is not in the app bundle or in git: on first use the app fetches Chromium's
// headless shell and Playwright's ffmpeg (for recordings) into its own data folder, as the local
// voices are fetched (docs/voices.md). Each file is pinned to the build the bundled playwright-core
// drives and checked against its SHA-256 before it is unpacked; a mismatch is deleted. Only
// Playwright's own CDN is fetched from. Nothing is run until its checksum matched.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

export type BrowserPart = 'chromium' | 'ffmpeg';

export interface PinnedFile {
  part: BrowserPart;
  /** The folder Playwright's registry looks in, under the browsers folder. */
  dir: string;
  url: string;
  sha256: string;
  bytes: number;
  /** The program, relative to `dir`. */
  executable: string;
}

/** playwright-core this catalog is pinned to (package.json pins the same version; install.test.ts
    checks its browsers.json still names these revisions). */
export const PLAYWRIGHT_VERSION = '1.65.1';
export const CHROMIUM_VERSION = '159.0.8154.6';
const CHROMIUM_REVISION = '1255';
const FFMPEG_REVISION = '1013';
export const REVISIONS = { 'chromium-headless-shell': CHROMIUM_REVISION, ffmpeg: FFMPEG_REVISION } as const;

const CDN = 'https://cdn.playwright.dev';
/** Where a download may come from, redirects included: Playwright's CDN, which sends Chrome for
    Testing builds on to Google's own storage. The checksum, not the host, is what is trusted. */
export const DOWNLOAD_HOSTS: readonly string[] = ['cdn.playwright.dev', 'playwright.download.prss.microsoft.com', 'storage.googleapis.com'];

const shell = (arch: 'arm64' | 'x64', sha256: string, bytes: number): PinnedFile => ({
  part: 'chromium', dir: `chromium_headless_shell-${CHROMIUM_REVISION}`,
  url: `${CDN}/builds/cft/${CHROMIUM_VERSION}/mac-${arch}/chrome-headless-shell-mac-${arch}.zip`,
  sha256, bytes, executable: `chrome-headless-shell-mac-${arch}/chrome-headless-shell`,
});
const ffmpeg = (file: string, sha256: string, bytes: number): PinnedFile => ({
  part: 'ffmpeg', dir: `ffmpeg-${FFMPEG_REVISION}`,
  url: `${CDN}/dbazure/download/playwright/builds/ffmpeg/${FFMPEG_REVISION}/${file}`,
  sha256, bytes, executable: 'ffmpeg-mac',
});

/** The pinned files per platform. Chromium's headless shell is BSD-licensed (with its bundled
    third-party notices, LICENSE.headless_shell in the archive); Playwright's ffmpeg build is
    LGPL-2.1 (COPYING.LGPLv2.1 in the archive) and is run as a separate program, never linked. */
export const CATALOG: Record<string, readonly PinnedFile[]> = {
  'darwin-arm64': [
    shell('arm64', 'b08e7beaf02a19e2ee5ed6955f9c3853ab9176cd5bb57ba87afbb82e9f81cc29', 105_717_002),
    ffmpeg('ffmpeg-mac-arm64.zip', '63e48ce8d4a6d9d496383e5ac557b26466e719fa29126bbbd5f5f7016ac9229c', 1_430_308),
  ],
  'darwin-x64': [
    shell('x64', '89c56fb080ab4e9ba76656d5669af2b2dfc313c11434871e8f4e351c08a5ffca', 111_689_718),
    ffmpeg('ffmpeg-mac.zip', 'ffdf08ab13def2b63e81ed9782e39debc5bd498220e8e134f9a36e984db6d9db', 1_549_708),
  ],
};

export const platformKey = (platform: string = process.platform, arch: string = process.arch): string => `${platform}-${arch}`;

const MARKER = 'INSTALLATION_COMPLETE';

export interface InstallProgress { part: BrowserPart; received: number; total: number }

export interface InstallerOptions {
  /** The browsers folder (app data; never the repository or the app bundle). */
  dir: string;
  /** False where nothing may be fetched (the demo): what is not there already is an error. */
  canDownload: boolean;
  files?: readonly PinnedFile[];
  fetch?: typeof fetch;
  /** Unpacks a zip into a folder (macOS's ditto). */
  unzip?: (zip: string, into: string) => Promise<void>;
  log?: (message: string) => void;
}

const ditto = async (zip: string, into: string): Promise<void> => {
  await promisify(execFile)('/usr/bin/ditto', ['-x', '-k', zip, into], { timeout: 300_000 });
};

const exists = (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false);

/** Fetches, checks and unpacks the pinned files, one install at a time. */
export class BrowserInstaller {
  private readonly files: readonly PinnedFile[];
  private readonly running = new Map<BrowserPart, Promise<string>>();
  private readonly listeners = new Set<(p: InstallProgress | null) => void>();

  constructor(private readonly opts: InstallerOptions) {
    this.files = opts.files ?? CATALOG[platformKey()] ?? [];
  }

  /** The browsers folder Playwright is pointed at. */
  get dir(): string { return this.opts.dir; }

  supported(): boolean { return this.files.length > 0; }

  /** The download's size, for the interface ("106 MB"). */
  bytes(parts: readonly BrowserPart[] = ['chromium', 'ffmpeg']): number {
    return this.files.filter((f) => parts.includes(f.part)).reduce((n, f) => n + f.bytes, 0);
  }

  onProgress(cb: (p: InstallProgress | null) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  private tell(p: InstallProgress | null): void {
    for (const cb of [...this.listeners]) cb(p);
  }

  private file(part: BrowserPart): PinnedFile {
    const f = this.files.find((x) => x.part === part);
    if (!f) throw new Error(`The agent's browser is not available on this platform (${platformKey()}).`);
    return f;
  }

  /** The program's path when it is installed and complete, else null. */
  async installed(part: BrowserPart): Promise<string | null> {
    const f = this.files.find((x) => x.part === part);
    if (!f) return null;
    const exe = path.join(this.opts.dir, f.dir, f.executable);
    return (await exists(path.join(this.opts.dir, f.dir, MARKER))) && (await exists(exe)) ? exe : null;
  }

  /** The program's path, fetched first when it is not there. Calls for the same part share one download. */
  ensure(part: BrowserPart): Promise<string> {
    const going = this.running.get(part);
    if (going) return going;
    const run = this.install(part).finally(() => { this.running.delete(part); this.tell(null); });
    this.running.set(part, run);
    return run;
  }

  /** Whether a download is running now. */
  busy(): boolean { return this.running.size > 0; }

  private async install(part: BrowserPart): Promise<string> {
    const ready = await this.installed(part);
    if (ready) return ready;
    const f = this.file(part);
    if (!this.opts.canDownload) throw new Error(`The agent's browser is not downloaded here (${f.dir}), and this run downloads nothing.`);
    const home = path.join(this.opts.dir, f.dir);
    const zip = path.join(this.opts.dir, `${f.dir}.zip.part`);
    await fs.mkdir(this.opts.dir, { recursive: true, mode: 0o700 });
    // A folder left by an interrupted install is not complete: start it again.
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(zip, { force: true });
    this.opts.log?.(`browser: downloading ${f.url}`);
    try {
      await this.download(f, zip);
      await fs.mkdir(home, { recursive: true, mode: 0o700 });
      await (this.opts.unzip ?? ditto)(zip, home);
      const exe = path.join(home, f.executable);
      if (!(await exists(exe))) throw new Error(`${f.dir}: the archive did not hold ${f.executable}`);
      await fs.chmod(exe, 0o755).catch(() => {});
      await fs.writeFile(path.join(home, MARKER), '');
      return exe;
    } catch (err) {
      await fs.rm(home, { recursive: true, force: true }).catch(() => {});
      throw err;
    } finally {
      await fs.rm(zip, { force: true }).catch(() => {});
    }
  }

  private async download(f: PinnedFile, to: string): Promise<void> {
    const res = await (this.opts.fetch ?? fetch)(f.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`The browser download failed (${res.status} from ${new URL(f.url).host}).`);
    const from = res.url ? new URL(res.url).hostname : new URL(f.url).hostname;
    if (!DOWNLOAD_HOSTS.includes(from)) throw new Error(`The browser download was redirected to ${from}, which is not one of the hosts the browser comes from.`);
    const hash = createHash('sha256');
    const out = createWriteStream(to, { mode: 0o600 });
    let received = 0;
    let told = 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        received += chunk.length;
        if (received > f.bytes) throw new Error(`${f.dir}: the download is larger than the pinned ${f.bytes} bytes.`);
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise<void>((resolve) => out.once('drain', resolve));
        if (received - told >= 512 * 1024 || received === f.bytes) { told = received; this.tell({ part: f.part, received, total: f.bytes }); }
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }
    const sum = hash.digest('hex');
    if (received !== f.bytes || sum !== f.sha256) {
      throw new Error(`${f.dir}: the download does not match its pinned checksum (got ${received} bytes, sha256 ${sum.slice(0, 12)}…), so it was deleted.`);
    }
  }

  /** Removes what was downloaded. */
  async remove(): Promise<void> {
    for (const f of this.files) await fs.rm(path.join(this.opts.dir, f.dir), { recursive: true, force: true });
  }
}
