// Playwright, as the browser desk uses it: the only file that touches playwright-core. A Surface is
// one driven page (a web page in the agent's own headless Chromium, or the window of a separate
// Agent canvas instance) with the few things an agent does to it. The Chromium is the pinned one
// in the app's data folder (install.ts); every session gets its own new context: an empty,
// in-memory profile that is gone when it closes. Nothing here can reach the owner's Chrome or
// Safari profile, their cookies, saved passwords or keychain: no channel, no user data folder, no
// attaching to a running browser.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Browser, BrowserContext, BrowserContextOptions, ElectronApplication, LaunchOptions, Locator, Page } from 'playwright-core';
import type { BrowserBox, BrowserPoint, BrowserTarget } from '../../shared/browser.ts';
import { isThrowawayProfile, type LaunchSpec } from './appTarget.ts';

export interface PlaywrightLike {
  chromium: { launch(options?: LaunchOptions): Promise<Browser> };
  _electron: { launch(options: { executablePath: string; args: string[]; env: Record<string, string>; cwd: string; timeout?: number }): Promise<ElectronApplication> };
}

export const PAGE_VIEWPORT = { width: 1280, height: 800 } as const;
const ACTION_MS = 15_000;
const NAV_MS = 30_000;
const MAX_READ = 24_000;
const MAX_LOG = 60;

/** How Chromium is started: headless, the pinned program, a throwaway profile Playwright makes and
    removes, and no keychain. Playwright's signal handlers stay off: this runs inside the app. */
export function chromiumLaunchOptions(executablePath: string): LaunchOptions {
  return {
    headless: true,
    executablePath,
    args: ['--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--use-mock-keychain'],
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  };
}

/** A session's context: a new, empty profile (no stored state), a fixed viewport, no permissions. */
export function contextOptions(): BrowserContextOptions {
  return { viewport: { ...PAGE_VIEWPORT }, acceptDownloads: true, permissions: [], locale: 'en-US' };
}

export interface ElementTarget { ref?: string | undefined; selector?: string | undefined; text?: string | undefined }

export const describeTarget = (t: ElementTarget): string =>
  t.ref ? `element ${t.ref}` : t.selector ? `\`${t.selector.slice(0, 80)}\`` : t.text ? `"${t.text.slice(0, 60)}"` : 'the page';

export interface Acted {
  /** For the live view: where and on what. Text from the page, shown to the owner only. */
  name: string | null;
  point?: BrowserPoint;
  box?: BrowserBox;
}

export interface SurfaceFrame { data: Buffer; width: number; height: number }

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 80);

/** One driven page. */
export class Surface {
  private page: Page;
  private casting = false;
  private wantFrames = false;
  private recordingPath: string | null = null;
  private lastFrameAt = 0;
  /** What the page logged and threw, newest last: read with browser_read mode "console". */
  readonly log: string[] = [];
  /** Addresses the page tried to go to that the gate stopped, and files it downloaded, since the last read. */
  readonly blocked: string[] = [];
  readonly downloads: string[] = [];
  readonly dialogs: string[] = [];
  onFrame: ((f: SurfaceFrame) => void) | null = null;
  onPage: (() => void) | null = null;
  /** How this surface's window is resized when it is not a page's viewport (the app's window). */
  resizer: ((width: number, height: number) => Promise<void>) | null = null;

  constructor(page: Page, readonly target: BrowserTarget, private readonly downloadsDir: string | null) {
    this.page = page;
    this.listen(page);
  }

  private listen(page: Page): void {
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') this.note(`[${m.type()}] ${oneLine(m.text(), 400)}`); });
    page.on('pageerror', (e) => this.note(`[uncaught] ${oneLine(e.message, 400)}`));
    page.on('dialog', (d) => {
      this.dialogs.push(`${d.type()}: ${oneLine(d.message(), 300)}`);
      // An alert is acknowledged; a question is declined, so a page cannot be talked into "OK".
      void (d.type() === 'alert' ? d.accept() : d.dismiss()).catch(() => {});
    });
    page.on('download', (d) => {
      if (!this.downloadsDir) { void d.cancel().catch(() => {}); return; }
      const file = path.join(this.downloadsDir, `${Date.now().toString(36)}-${safeName(d.suggestedFilename()) || 'download'}`);
      void fs.mkdir(this.downloadsDir, { recursive: true, mode: 0o700 }).then(() => d.saveAs(file)).then(() => { this.downloads.push(file); }, () => {});
    });
  }

  private note(line: string): void {
    this.log.push(line);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
  }

  /** A page the driven page opened (a new tab) becomes the one driven. */
  async adopt(page: Page): Promise<void> {
    const was = { frames: this.wantFrames, recording: this.recordingPath };
    await this.stopCast();
    this.page = page;
    this.listen(page);
    this.wantFrames = was.frames;
    // A recording stays with the page it began on: it was saved when its cast stopped.
    this.recordingPath = null;
    await this.syncCast();
    this.onPage?.();
  }

  get current(): Page { return this.page; }
  get recording(): boolean { return this.recordingPath !== null; }
  url(): string { return this.page.url(); }
  async title(): Promise<string> { return oneLine(await this.page.title().catch(() => ''), 120); }

  async size(): Promise<{ width: number; height: number }> {
    const v = this.page.viewportSize();
    if (v) return v;
    return this.page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => ({ width: 1440, height: 900 }));
  }

  // ── The live view and recordings ────────────────────────────────────────────────────────

  /** Frames flow only while someone watches or a recording runs. */
  async watch(on: boolean): Promise<void> {
    if (this.wantFrames === on) return;
    this.wantFrames = on;
    if (this.recordingPath === null) await this.syncCast();
    if (on) await this.snap();
  }

  private async stopCast(): Promise<void> {
    if (!this.casting) return;
    this.casting = false;
    await this.page.screencast.hideActions().catch(() => {});
    await this.page.screencast.stop().catch(() => {});
  }

  private async syncCast(): Promise<void> {
    await this.stopCast();
    if (this.recordingPath === null && !this.wantFrames) return;
    const size = await this.size();
    try {
      await this.page.screencast.start({
        ...(this.recordingPath !== null ? { path: this.recordingPath, size } : {}),
        quality: 60,
        onFrame: (f) => {
          this.lastFrameAt = Date.now();
          this.onFrame?.({ data: f.data, width: f.viewportWidth || size.width, height: f.viewportHeight || size.height });
        },
      });
      this.casting = true;
      // A recording shows the pointer and what was done; the live view draws its own marks.
      if (this.recordingPath !== null) await this.page.screencast.showActions({ position: 'top-right', duration: 700 }).catch(() => {});
    } catch (err) {
      this.casting = false;
      if (this.recordingPath !== null) { this.recordingPath = null; throw err; }
    }
  }

  /** One still frame for the live view, when the stream sent none lately (a page that does not repaint). */
  async snap(sinceMs = 0): Promise<void> {
    if (!this.onFrame || (sinceMs > 0 && Date.now() - this.lastFrameAt < sinceMs)) return;
    try {
      const data = await this.page.screenshot({ type: 'jpeg', quality: 60, timeout: 4000, animations: 'allow', caret: 'initial' });
      const size = await this.size();
      this.lastFrameAt = Date.now();
      this.onFrame?.({ data, ...size });
    } catch { /* the page is going away */ }
  }

  /** Gives the page a new size: a web page's viewport, or the launched app's window. The live
      picture follows; a recording keeps the size it began with. */
  async resize(width: number, height: number): Promise<{ width: number; height: number }> {
    if (this.resizer) await this.resizer(width, height);
    else await this.page.setViewportSize({ width, height });
    if (this.recordingPath === null && this.casting) await this.syncCast();
    return this.size();
  }

  async startRecording(file: string): Promise<void> {
    if (this.recordingPath !== null) throw new Error('A recording is already running: stop it first.');
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    this.recordingPath = file;
    await this.syncCast();
  }

  /** Ends the recording and returns its file, or null when none ran. */
  async stopRecording(): Promise<string | null> {
    const file = this.recordingPath;
    if (file === null) return null;
    this.recordingPath = null;
    await this.syncCast();
    return (await fs.stat(file).then((s) => s.size > 0, () => false)) ? file : null;
  }

  async dispose(): Promise<string | null> {
    const file = this.recordingPath;
    this.wantFrames = false;
    this.recordingPath = null;
    await this.stopCast();
    this.onFrame = null;
    return file !== null && (await fs.stat(file).then((s) => s.size > 0, () => false)) ? file : null;
  }

  // ── What an agent does ──────────────────────────────────────────────────────────────────

  private locate(t: ElementTarget): Locator {
    if (t.ref) return this.page.locator(`aria-ref=${t.ref.replace(/[^A-Za-z0-9_-]/g, '')}`);
    if (t.selector) return this.page.locator(t.selector).first();
    if (t.text) return this.page.getByText(t.text).first();
    throw new Error('Name the element: `ref` (from browser_read), `selector` (CSS) or `text` (what it says).');
  }

  private async where(loc: Locator): Promise<Acted> {
    const [box, size, name] = await Promise.all([
      loc.boundingBox({ timeout: 2000 }).catch(() => null),
      this.size(),
      loc.evaluate((el) => (el.getAttribute('aria-label') || (el as HTMLInputElement).labels?.[0]?.innerText || (el as HTMLElement).innerText
        || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || el.tagName.toLowerCase()), undefined, { timeout: 2000 }).catch(() => null),
    ]);
    const acted: Acted = { name: name ? oneLine(String(name), 60) : null };
    if (box && size.width > 0 && size.height > 0) {
      const clamp = (n: number) => Math.min(1, Math.max(0, n));
      acted.box = { x: clamp(box.x / size.width), y: clamp(box.y / size.height), w: clamp(box.width / size.width), h: clamp(box.height / size.height) };
      acted.point = { x: clamp((box.x + box.width / 2) / size.width), y: clamp((box.y + box.height / 2) / size.height) };
    }
    return acted;
  }

  async open(url: string): Promise<{ status: number | null }> {
    const res = await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_MS });
    await this.page.waitForLoadState('load', { timeout: 5000 }).catch(() => {});
    return { status: res?.status() ?? null };
  }

  async click(t: ElementTarget, o: { button?: 'left' | 'right' | 'middle'; double?: boolean } = {}): Promise<Acted> {
    const loc = this.locate(t);
    await loc.waitFor({ state: 'visible', timeout: ACTION_MS });
    const acted = await this.where(loc);
    await loc.click({ timeout: ACTION_MS, button: o.button ?? 'left', clickCount: o.double ? 2 : 1 });
    return acted;
  }

  async type(t: ElementTarget, text: string, o: { append?: boolean; submit?: boolean } = {}): Promise<Acted> {
    const loc = this.locate(t);
    await loc.waitFor({ state: 'visible', timeout: ACTION_MS });
    const acted = await this.where(loc);
    if (o.append) await loc.pressSequentially(text, { timeout: ACTION_MS });
    else await loc.fill(text, { timeout: ACTION_MS });
    if (o.submit) await loc.press('Enter', { timeout: ACTION_MS });
    return acted;
  }

  async press(key: string, t?: ElementTarget): Promise<void> {
    if (t && (t.ref || t.selector || t.text)) await this.locate(t).press(key, { timeout: ACTION_MS });
    else await this.page.keyboard.press(key);
  }

  async waitFor(w: { text?: string | undefined; selector?: string | undefined; gone?: boolean | undefined; url?: string | undefined; ms?: number | undefined; timeout?: number | undefined }): Promise<string> {
    const timeout = Math.min(Math.max(w.timeout ?? ACTION_MS, 100), 120_000);
    if (w.ms !== undefined) { await this.page.waitForTimeout(Math.min(Math.max(w.ms, 0), 30_000)); return `Waited ${w.ms} ms.`; }
    if (w.url !== undefined) {
      const wanted = w.url;
      await this.page.waitForURL((u) => u.href.includes(wanted), { timeout });
      return `The address now contains ${wanted}.`;
    }
    if (w.text === undefined && w.selector === undefined) {
      await this.page.waitForLoadState('load', { timeout });
      return 'The page finished loading.';
    }
    const loc = w.selector !== undefined ? this.page.locator(w.selector).first() : this.page.getByText(w.text!).first();
    await loc.waitFor({ state: w.gone ? 'hidden' : 'visible', timeout });
    return `${describeTarget({ selector: w.selector, text: w.text })} is ${w.gone ? 'gone' : 'there'}.`;
  }

  /** The page as text: an accessibility snapshot with element refs, the visible text, or the console. */
  async read(mode: 'snapshot' | 'text' | 'console', selector?: string): Promise<string> {
    let text: string;
    if (mode === 'console') text = this.log.length === 0 ? '(no errors or warnings were logged)' : this.log.join('\n');
    else if (mode === 'text') text = await this.page.locator(selector ?? 'body').first().innerText({ timeout: ACTION_MS });
    else text = selector !== undefined ? await this.page.locator(selector).first().ariaSnapshot({ timeout: ACTION_MS }) : await this.page.ariaSnapshot({ mode: 'ai', timeout: ACTION_MS });
    return text.length > MAX_READ ? `${text.slice(0, MAX_READ)}\n… (cut: ${text.length - MAX_READ} more characters; read a part with \`selector\`)` : text;
  }

  async screenshot(file: string, o: { fullPage?: boolean | undefined; target?: ElementTarget | undefined } = {}): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const t = o.target;
    if (t && (t.ref || t.selector || t.text)) await this.locate(t).screenshot({ path: file, timeout: ACTION_MS });
    else await this.page.screenshot({ path: file, fullPage: o.fullPage === true, timeout: ACTION_MS });
  }

  /** Runs the agent's script in the driven page (never in the app's own): an expression, or
      statements with a `return`. The answer is what it evaluates to, as JSON. */
  async evaluate(script: string): Promise<string> {
    const body = /\breturn\b/.test(script) || /;\s*\S/.test(script.trim().replace(/;$/, '')) ? `(async () => { ${script}\n})()` : `(async () => (${script.trim().replace(/;$/, '')}\n))()`;
    const value: unknown = await this.page.evaluate(body);
    let out: string;
    try { out = value === undefined ? 'undefined' : JSON.stringify(value, null, 2) ?? String(value); } catch { out = String(value); }
    return out.length > MAX_READ ? `${out.slice(0, MAX_READ)}\n… (cut)` : out;
  }

  async upload(t: ElementTarget, files: string[]): Promise<Acted> {
    const loc = this.locate(t);
    const acted = await this.where(loc);
    await loc.setInputFiles(files, { timeout: ACTION_MS });
    return acted;
  }
}

// ── The agent's Chromium ────────────────────────────────────────────────────────────────────

export interface PageSessionOptions {
  /** Whether a navigation the page starts itself may go through (gate.ts). */
  mayNavigate(url: URL): boolean;
  downloadsDir: string;
}

/** One session's context in the shared headless Chromium. */
export class PageSession {
  readonly surface: Surface;
  /** An address the owner approved for the next navigation (with the redirects that follow it). */
  approved: string | null = null;
  /** Hosts an approved navigation ended on (its redirects): the page may stay there. */
  private readonly landed = new Set<string>();

  private constructor(private readonly context: BrowserContext, page: Page, private readonly opts: PageSessionOptions) {
    this.surface = new Surface(page, 'page', opts.downloadsDir);
    this.guard(page);
    context.on('page', (p) => {
      if (p === this.surface.current) return;
      this.guard(p);
      void this.surface.adopt(p).catch(() => {});
    });
  }

  /** A redirect is not seen by the route below (the browser follows it itself), so where the
      page ends up is checked as well, at once and again around every tool call (enforce). */
  private guard(page: Page): void {
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame() && page === this.surface.current) void this.enforce().catch(() => {}); });
  }

  static async create(browser: Browser, opts: PageSessionOptions): Promise<PageSession> {
    const context = await browser.newContext(contextOptions());
    context.setDefaultTimeout(ACTION_MS);
    const holder: { session: PageSession | null } = { session: null };
    await context.route('**/*', async (route) => {
      const req = route.request();
      const s = holder.session;
      if (!s || !req.isNavigationRequest() || req.frame().parentFrame() !== null) { await route.fallback(); return; }
      let url: URL;
      try { url = new URL(req.url()); } catch { await route.abort('blockedbyclient'); return; }
      if ((s.approved !== null && req.url() === s.approved) || opts.mayNavigate(url)) { await route.fallback(); return; }
      s.surface.blocked.push(url.href.slice(0, 300));
      // "No content": the browser stays on the page it is on, instead of showing an error page.
      await route.fulfill({ status: 204, body: '' });
    });
    const page = await context.newPage();
    const session = new PageSession(context, page, opts);
    holder.session = session;
    return session;
  }

  /** Opens an address the gate let through. With `approved` (the owner said yes, or the task
      names the site) its redirects may leave the site; otherwise where it lands is checked. */
  async open(url: string, approved: boolean): Promise<{ status: number | null; stopped: string | null }> {
    // A prior redirect can report its blocked URL before the blank navigation finishes.
    // Finish that navigation before granting the next open its own approval scope.
    if (this.blanking) await this.blanking;
    this.approved = url;
    this.following = approved;
    const before = this.surface.blocked.length;
    try {
      const { status } = await this.surface.open(url).catch(async (error: unknown) => {
        // The redirect guard can start its blank navigation before Chromium finishes open().
        if (approved || this.surface.blocked.length === before) throw error;
        await this.surface.current.waitForURL('about:blank', { waitUntil: 'commit', timeout: 5000 });
        return { status: null };
      });
      if (approved) { try { this.landed.add(new URL(this.surface.url()).hostname.toLowerCase()); } catch { /* not an address */ } }
      if (approved) return { status, stopped: null };
      // The guard may have taken the page off a redirect's target already.
      const stopped = await this.enforce() ?? (this.surface.blocked.length > before ? this.surface.blocked[this.surface.blocked.length - 1]! : null);
      return { status, stopped };
    } finally {
      this.approved = null;
      this.following = false;
    }
  }
  private following = false;
  private blanking?: Promise<string | null>;

  /** Takes the page off an address it may not be on (a redirect that left this Mac, a script that
      moved it): it goes blank, and the address is reported as stopped. */
  async enforce(): Promise<string | null> {
    if (this.blanking) return this.blanking;
    if (this.following) return null;
    let url: URL;
    try { url = new URL(this.surface.url()); } catch { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (this.landed.has(url.hostname.toLowerCase()) || this.opts.mayNavigate(url)) return null;
    const href = url.href.slice(0, 300);
    this.surface.blocked.push(href);
    const page = this.surface.current;
    this.blanking = page.goto('about:blank', { timeout: 5000 }).then(() => href, () => href);
    try { return await this.blanking; } finally { this.blanking = undefined; }
  }

  /** The cookies this session's profile holds (a new one holds none). */
  async cookieCount(): Promise<number> { return (await this.context.cookies()).length; }

  /** Closes the context: its profile is gone. Returns a recording that was still running. */
  async close(): Promise<string | null> {
    const file = await this.surface.dispose().catch(() => null);
    await this.context.close().catch(() => {});
    return file;
  }
}

/** The one headless Chromium all sessions' contexts live in; it ends when the last one closes. */
export class ChromiumHost {
  private browser: Promise<Browser> | null = null;
  private open = 0;

  constructor(private readonly load: () => Promise<PlaywrightLike>, private readonly executable: () => Promise<string>) {}

  async session(opts: PageSessionOptions): Promise<PageSession> {
    this.browser ??= (async () => (await this.load()).chromium.launch(chromiumLaunchOptions(await this.executable())))();
    let browser: Browser;
    try {
      browser = await this.browser;
      if (!browser.isConnected()) throw new Error('gone');
    } catch (err) {
      this.browser = null;
      if ((err as Error).message !== 'gone') throw err;
      return this.session(opts);
    }
    const session = await PageSession.create(browser, opts);
    this.open += 1;
    const close = session.close.bind(session);
    let closed = false;
    session.close = async () => {
      if (closed) return null;
      closed = true;
      const file = await close();
      this.open -= 1;
      if (this.open <= 0) await this.shutdown();
      return file;
    };
    return session;
  }

  running(): boolean { return this.browser !== null; }

  async shutdown(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    this.open = 0;
    if (b) await b.then((x) => x.close(), () => {}).catch(() => {});
  }
}

// ── A separate Agent canvas ─────────────────────────────────────────────────────────────────

/** An instance of Agent canvas this app started, and only that one. */
export class AppInstance {
  readonly surface: Surface;
  private ended = false;

  private constructor(private readonly app: ElectronApplication, page: Page, readonly spec: LaunchSpec, readonly version: string | null, readonly userData: string, readonly packaged: boolean) {
    this.surface = new Surface(page, 'app', null);
    // The instance's own window, through its main process: the page has no viewport to set.
    this.surface.resizer = async (width, height) => {
      await this.app.evaluate(({ BrowserWindow }, s) => { BrowserWindow.getAllWindows()[0]?.setContentSize(s.width, s.height); }, { width, height });
      await page.waitForFunction((s) => Math.abs(window.innerWidth - s.width) <= 2 && Math.abs(window.innerHeight - s.height) <= 2, { width, height }, { timeout: 3000 }).catch(() => {});
    };
  }

  static async launch(pw: PlaywrightLike, spec: LaunchSpec): Promise<AppInstance> {
    for (const need of spec.needs) {
      if (!(await fs.stat(need).then(() => true, () => false))) {
        throw new Error(spec.build === 'installed' ? `Agent canvas is not installed at ${need}.`
          : spec.build === 'dev' ? `${need} is missing: run \`npm run build\` in that checkout first.`
          : `${need} is missing: run \`npm run package\` in that checkout first.`);
      }
    }
    const app = await pw._electron.launch({ executablePath: spec.executablePath, args: spec.args, env: spec.env, cwd: spec.cwd, timeout: 60_000 });
    const kill = () => { try { app.process().kill('SIGKILL'); } catch { /* gone */ } };
    try {
      const facts = await app.evaluate(({ app: a }) => ({ version: a.getVersion(), userData: a.getPath('userData'), packaged: a.isPackaged }));
      // Never an instance that would read or write the owner's own data.
      if (!isThrowawayProfile(facts.userData)) throw new Error(`The launched app did not start as a demo with a throwaway profile (its data folder is ${facts.userData}), so it was ended at once.`);
      const page = await app.firstWindow({ timeout: 45_000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});
      // An unpackaged Electron answers with its own version: a dev build's is in its checkout.
      const own = spec.versionFile && !facts.packaged
        ? await fs.readFile(spec.versionFile, 'utf8').then((t) => { const v = (JSON.parse(t) as { version?: unknown }).version; return typeof v === 'string' ? v : null; }, () => null)
        : null;
      return new AppInstance(app, page, spec, own ?? (facts.version || null), facts.userData, facts.packaged);
    } catch (err) {
      kill();
      throw err;
    }
  }

  get pid(): number | undefined { return this.app.process().pid; }

  /** Ends the instance this app started: asked to quit, then killed if it lingers. Its demo
      profile removes itself on the way out; what is left of it is removed here. */
  async close(): Promise<string | null> {
    if (this.ended) return null;
    this.ended = true;
    const file = await this.surface.dispose().catch(() => null);
    const proc = this.app.process();
    if (proc.exitCode === null && proc.signalCode === null) {
      const gone = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
      proc.kill('SIGTERM');
      // A throwaway demo has nothing to save: it is not waited on for long.
      const hard = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* gone */ } }, 2500);
      await gone.finally(() => clearTimeout(hard));
    }
    if (isThrowawayProfile(this.userData)) await fs.rm(this.userData, { recursive: true, force: true }).catch(() => {});
    return file;
  }
}

/** Loads playwright-core once, pointed at the app's own browsers folder (where install.ts puts
    the pinned Chromium and ffmpeg). The variable is set only while the module loads, so sessions
    the app starts never inherit it and their own Playwright keeps using its own browsers. */
export function playwrightLoader(browsersDir: string): () => Promise<PlaywrightLike> {
  let loaded: Promise<PlaywrightLike> | null = null;
  return () => (loaded ??= (async () => {
    const before = process.env.PLAYWRIGHT_BROWSERS_PATH;
    process.env.PLAYWRIGHT_BROWSERS_PATH = browsersDir;
    try {
      const mod = await import('playwright-core') as unknown as { default?: PlaywrightLike } & PlaywrightLike;
      return mod.default ?? mod;
    } finally {
      if (before === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
      else process.env.PLAYWRIGHT_BROWSERS_PATH = before;
    }
  })());
}
