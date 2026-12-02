// The browser desk: every session's browser, what it may do, and what the owner sees of it
// (docs/browser.md). A tool call comes in with the session it belongs to; the desk checks it
// against the session's safety level (gate.ts), asks the owner on an approval card when the gate
// says so, drives the page (driver.ts), saves evidence into the session's artifacts folder
// (walkthrough.ts), and tells the page what is happening (shared/browser.ts). The owner's Stop
// closes the session's browser and refuses its calls until the owner allows them again.
//
// What a page says never decides anything here: it is returned to the agent inside a marked block
// (tools.ts pageContent) and shown to the owner as plain text.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { ApprovalAnswer } from '../../shared/chat.ts';
import type { BrowserAction, BrowserActionKind, BrowserFrame, BrowserTarget, BrowserView } from '../../shared/browser.ts';
import type { SafetyLevel } from '../../shared/safety.ts';
import { launchSpec, type AppBuild } from './appTarget.ts';
import { AppInstance, ChromiumHost, describeTarget, type Acted, type PageSession, type PlaywrightLike, type Surface } from './driver.ts';
import { gateLaunch, gateNavigation, gatePageNavigation, gateScript, insideRoots, parseAddress, taskHosts, type Verdict } from './gate.ts';
import type { BrowserInstaller } from './install.ts';
import type { OwnerAsk } from './offer.ts';
import { pageContent, toolByName, type SessionOps, type ToolResult } from './tools.ts';
import { DOWNLOADS_DIR, evidencePath, noteEvidence, sweepDownloads, writeWalkthrough } from './walkthrough.ts';

/** What the desk needs of the app. Main implements it over the store, the engines and the artifacts. */
export interface DeskHost {
  /** The session's artifacts folder (it may not exist yet). */
  artifactsDir(cardId: string): string;
  /** Something was saved there: the app reads the folder again. */
  artifactsChanged(cardId: string): void;
  /** The session's safety level, or null when it has none saved. */
  safety(cardId: string): SafetyLevel | null;
  /** What the owner asked of the session (its prompts): the sites its task names. */
  taskText(cardId: string): string;
  sessionName(cardId: string): string | null;
  /** An approval card in the session's chat. */
  ask(cardId: string, ask: OwnerAsk): Promise<ApprovalAnswer>;
}

export interface DeskOptions {
  host: DeskHost;
  installer: BrowserInstaller;
  playwright: () => Promise<PlaywrightLike>;
  /** This process's environment: a launched app instance gets only its plain variables. */
  env?: NodeJS.ProcessEnv;
  /** Where the installed app is (tests point it elsewhere). */
  installedApp?: string;
  now?: () => number;
  /** A session's browser is closed after this long with no call. */
  idleMs?: number;
  /** How long a first call waits for the Chromium download before it says "call again". */
  downloadWaitMs?: number;
  log?: (message: string) => void;
}

/** The session a call belongs to, by its card. */
export interface SessionKey { provider: 'claude' | 'codex' | 'acp'; cardId: string; cwd: string }

interface Session {
  key: SessionKey;
  page: PageSession | null;
  app: AppInstance | null;
  appScratch: string | null;
  active: BrowserTarget | null;
  view: BrowserView;
  queue: Promise<unknown>;
  stopped: boolean;
  allowedHosts: Set<string>;
  allowedScripts: Set<string>;
  watchers: Set<(f: BrowserFrame) => void>;
  seq: number;
  lastFrameAt: number;
  quiet: NodeJS.Timeout | null;
  idle: NodeJS.Timeout | null;
}

const STOPPED = 'The owner stopped this session\'s browser. Do not call the browser tools again until the owner allows it (the "Agent browser" tab has the button); tell them what you still wanted to check.';
const FRAME_GAP_MS = 110;
const QUIET_MS = 3000;

const mb = (bytes: number): string => (bytes / 1_000_000).toFixed(0);
const quote = (s: string): string => `"${s}"`;
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms).unref?.(); });

/** A failure in the tool's own words: Playwright's first line, without its call log (which quotes the page). */
export function explain(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err)).replace(/\u001b\[[0-9;]*m/g, '');
  if (/ERR_BLOCKED_BY_CLIENT/.test(raw)) return 'The page went to an address that is not approved for this session, so the navigation was stopped.';
  if (/Target (page, context or browser has been )?closed|browser has been closed|Target closed/i.test(raw)) return 'The browser was closed while this ran.';
  const first = raw.split('\n')[0]!.replace(/^[a-zA-Z.]+: /, '').trim();
  const hint = /Timeout \d+ms exceeded/.test(first) ? ' The element may not be there: read the page (browser_read) and name it by its ref.' : '';
  return `${first.slice(0, 400)}${hint}`;
}

export class BrowserDesk {
  private readonly sessions = new Map<string, Session>();
  private readonly listeners = new Set<(views: Record<string, BrowserView>) => void>();
  private readonly chromium: ChromiumHost;
  private readonly now: () => number;
  private telling = false;
  private closed = false;

  constructor(private readonly opts: DeskOptions) {
    this.now = opts.now ?? Date.now;
    this.chromium = new ChromiumHost(opts.playwright, () => opts.installer.ensure('chromium'));
    opts.installer.onProgress((p) => {
      for (const s of this.sessions.values()) {
        if (s.view.phase !== 'downloading') continue;
        this.patch(s, { download: p && p.part === 'chromium' ? { received: p.received, total: p.total } : s.view.download });
      }
    });
  }

  // ── What the page is told ───────────────────────────────────────────────────────────────

  /** Every session with a browser to show. */
  views(): Record<string, BrowserView> {
    const out: Record<string, BrowserView> = {};
    for (const [id, s] of this.sessions) if (s.view.phase !== 'closed') out[id] = s.view;
    return out;
  }

  onViews(cb: (views: Record<string, BrowserView>) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  private patch(s: Session, change: Partial<BrowserView>): void {
    s.view = { ...s.view, ...change, at: this.now() };
    if (this.telling) return;
    this.telling = true;
    queueMicrotask(() => {
      this.telling = false;
      const views = this.views();
      for (const cb of [...this.listeners]) cb(views);
    });
  }

  /** Frames of a session's browser, while the returned function has not been called. */
  watch(cardId: string, cb: (f: BrowserFrame) => void): () => void {
    const s = this.sessions.get(cardId);
    if (!s) return () => {};
    s.watchers.add(cb);
    void this.syncWatch(s);
    return () => {
      s.watchers.delete(cb);
      void this.syncWatch(s);
    };
  }

  private activeSurface(s: Session): Surface | null {
    return s.active === 'app' ? s.app?.surface ?? null : s.active === 'page' ? s.page?.surface ?? null : null;
  }

  private async syncWatch(s: Session): Promise<void> {
    const on = s.watchers.size > 0;
    const active = this.activeSurface(s);
    for (const surface of [s.page?.surface, s.app?.surface]) {
      if (!surface) continue;
      await surface.watch(on && surface === active).catch(() => {});
    }
  }

  private bind(s: Session, surface: Surface): void {
    surface.onFrame = (f) => {
      if (surface !== this.activeSurface(s) || s.watchers.size === 0) return;
      const at = this.now();
      if (at - s.lastFrameAt < FRAME_GAP_MS) return;
      s.lastFrameAt = at;
      const frame: BrowserFrame = { sessionId: s.key.cardId, data: f.data, width: f.width, height: f.height, at };
      for (const cb of [...s.watchers]) cb(frame);
    };
    surface.onPage = () => { void this.refresh(s); };
  }

  // ── The owner's controls ────────────────────────────────────────────────────────────────

  /** Stop: closes the session's browser and any app instance it launched (recordings are kept)
      and refuses its calls until allow(). */
  async stop(cardId: string): Promise<void> {
    const s = this.sessions.get(cardId);
    if (!s) return;
    s.stopped = true;
    await this.closeAll(s);
    this.patch(s, { phase: 'stopped', recording: false, asking: null, download: null });
  }

  /** The owner lets the agent use the browser again. */
  allow(cardId: string): void {
    const s = this.sessions.get(cardId);
    if (!s || !s.stopped) return;
    s.stopped = false;
    this.patch(s, { phase: 'closed', action: null });
  }

  /** Whether the owner stopped this session's browser. */
  stoppedFor(cardId: string): boolean { return this.sessions.get(cardId)?.stopped === true; }

  /** Ends everything: every browser, every launched instance. */
  async shutdown(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.sessions.values()].map((s) => this.closeAll(s).catch(() => {})));
    await this.chromium.shutdown();
  }

  // ── A tool call ─────────────────────────────────────────────────────────────────────────

  /** Runs one tool for a session, one at a time per session. Never throws: a failure is the answer. */
  call(key: SessionKey, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = toolByName(name);
    if (!tool) return Promise.resolve({ isError: true, text: `There is no browser tool named ${name}.` });
    const parsed = z.object(tool.shape).safeParse(args ?? {});
    if (!parsed.success) {
      return Promise.resolve({ isError: true, text: `Bad arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}` });
    }
    if (this.closed) return Promise.resolve({ isError: true, text: 'Agent canvas is quitting.' });
    const s = this.session(key);
    const run = async (): Promise<ToolResult> => {
      if (s.stopped) return { isError: true, text: STOPPED };
      this.touch(s);
      try {
        return { isError: false, text: await tool.run(this.ops(s), parsed.data as Record<string, unknown>) };
      } catch (err) {
        if (s.stopped) return { isError: true, text: STOPPED };
        if (err instanceof Soft) return { isError: false, text: err.message };
        return { isError: true, text: `${name} failed: ${explain(err)}` };
      } finally {
        this.touch(s);
      }
    };
    const next = s.queue.then(run, run);
    s.queue = next.catch(() => {});
    return next;
  }

  private session(key: SessionKey): Session {
    const known = this.sessions.get(key.cardId);
    if (known) { known.key = key; return known; }
    const s: Session = {
      key, page: null, app: null, appScratch: null, active: null,
      view: { sessionId: key.cardId, phase: 'closed', target: null, url: null, title: null, recording: false, action: null, download: null, app: null, viewport: null, asking: null, at: this.now() },
      queue: Promise.resolve(), stopped: false, allowedHosts: new Set(), allowedScripts: new Set(), watchers: new Set(),
      seq: 0, lastFrameAt: 0, quiet: null, idle: null,
    };
    this.sessions.set(key.cardId, s);
    return s;
  }

  private level(s: Session): SafetyLevel {
    return this.opts.host.safety(s.key.cardId) ?? 'auto';
  }

  private touch(s: Session): void {
    if (s.idle) clearTimeout(s.idle);
    s.idle = setTimeout(() => {
      s.queue = s.queue.then(async () => {
        if (!s.page && !s.app) return;
        await this.closeAll(s);
        if (!s.stopped) this.patch(s, { phase: 'closed' });
      });
    }, this.opts.idleMs ?? 10 * 60_000);
    s.idle.unref?.();
  }

  private settle(s: Session): void {
    if (s.quiet) clearTimeout(s.quiet);
    s.quiet = setTimeout(() => {
      if (s.view.phase === 'driving') this.patch(s, { phase: s.page || s.app ? 'idle' : 'closed' });
    }, QUIET_MS);
    s.quiet.unref?.();
  }

  private async refresh(s: Session): Promise<void> {
    const surface = this.activeSurface(s);
    if (!surface) { this.patch(s, { target: null, url: null, title: null, recording: false, viewport: null }); return; }
    const [title, viewport] = await Promise.all([surface.title().catch(() => ''), surface.size().catch(() => null)]);
    this.patch(s, { target: surface.target, url: surface.target === 'app' ? null : surface.url(), title: title || null, recording: surface.recording, viewport });
  }

  /** Shows an action in the live view while it runs, and how it ended. */
  private async act<T extends Acted | void>(s: Session, surface: Surface | null, kind: BrowserActionKind, label: string, fn: () => Promise<T>): Promise<T> {
    const action: BrowserAction = { id: ++s.seq, at: this.now(), kind, label, status: 'running' };
    this.patch(s, { phase: s.view.phase === 'downloading' || s.view.phase === 'starting' ? s.view.phase : 'driving', action, asking: null });
    try {
      const acted = await fn();
      const a = acted as Acted | undefined;
      this.patch(s, { phase: 'driving', action: { ...action, status: 'done', label: a?.name ? `${label} ${quote(a.name)}` : label, ...(a?.point ? { point: a.point } : {}), ...(a?.box ? { box: a.box } : {}) } });
      return acted;
    } catch (err) {
      this.patch(s, { action: { ...action, status: 'failed' } });
      throw err;
    } finally {
      if (!s.stopped) {
        await this.refresh(s).catch(() => {});
        if (s.watchers.size > 0) void (surface ?? this.activeSurface(s))?.snap(250);
        this.settle(s);
      }
    }
  }

  /** The owner's answer to what the gate asks; true when they said "always". */
  private async decide(s: Session, verdict: Verdict, refused: string): Promise<boolean> {
    if (verdict.kind === 'allow') return false;
    if (verdict.kind === 'refuse') throw new Error(verdict.reason);
    const before = s.view.phase;
    this.patch(s, { phase: 'asking', asking: verdict.title });
    let answer: ApprovalAnswer;
    try {
      answer = await this.opts.host.ask(s.key.cardId, { title: verdict.title, detail: verdict.detail, alwaysLabel: verdict.alwaysLabel, info: verdict.info });
    } catch {
      answer = 'deny';
    }
    this.patch(s, { phase: before === 'asking' ? 'idle' : before, asking: null });
    if (s.stopped) throw new Error(STOPPED);
    if (answer === 'deny') throw new Error(refused);
    return answer === 'allowAlways' && verdict.remember !== null;
  }

  private navigationContext(s: Session): { task: Set<string>; allowed: Set<string> } {
    return { task: taskHosts(this.opts.host.taskText(s.key.cardId)), allowed: s.allowedHosts };
  }

  /** What changed around the page since the last answer: where it is, what was stopped, what it downloaded or said. */
  private async facts(s: Session, surface: Surface): Promise<string> {
    const lines: string[] = [];
    if (surface.target === 'page' && s.page?.surface === surface) await s.page.enforce().catch(() => null);
    if (surface.target === 'page') lines.push(`Now at ${surface.url()}`);
    const title = await surface.title().catch(() => '');
    if (title) lines.push(`Title (from the page): ${quote(title)}`);
    for (const u of surface.blocked.splice(0)) lines.push(`The page tried to go to ${u}; that was stopped, because the address is not approved for this session. If the task needs it, open it with browser_open (the owner may be asked).`);
    for (const f of surface.downloads.splice(0)) lines.push(`The page downloaded a file, kept for a day in ${f}`);
    const dialogs = surface.dialogs.splice(0);
    if (dialogs.length > 0) lines.push(`The page showed ${dialogs.length === 1 ? 'a dialog' : 'dialogs'}, dismissed without agreeing:\n${pageContent(surface.url(), dialogs.join('\n'))}`);
    return lines.join('\n');
  }

  private surfaceFor(s: Session, target: BrowserTarget | undefined): Surface {
    const t = target ?? s.active;
    if (t === 'app') {
      if (!s.app) throw new Error('No Agent canvas instance is running: start one with app_launch.');
      if (s.active !== 'app') { s.active = 'app'; void this.syncWatch(s); }
      return s.app.surface;
    }
    if (t === 'page') {
      if (!s.page) throw new Error('No page is open: open one with browser_open.');
      if (s.active !== 'page') { s.active = 'page'; void this.syncWatch(s); }
      return s.page.surface;
    }
    throw new Error('Nothing is open yet: open a page with browser_open, or start the app with app_launch.');
  }

  private async ensurePage(s: Session): Promise<PageSession> {
    if (s.page) return s.page;
    const { installer } = this.opts;
    if (!installer.supported()) throw new Error(`The agent's browser is not available on this platform (${process.platform}-${process.arch}).`);
    if (!(await installer.installed('chromium'))) {
      this.patch(s, { phase: 'downloading', target: 'page', download: { received: 0, total: installer.bytes(['chromium']) } });
      const fetching = installer.ensure('chromium');
      const done = await Promise.race([fetching.then(() => true), sleep(this.opts.downloadWaitMs ?? 40_000).then(() => false)]);
      if (!done) {
        fetching.then(() => { if (s.view.phase === 'downloading') this.patch(s, { phase: 'closed', download: null }); },
          () => { if (s.view.phase === 'downloading') this.patch(s, { phase: 'closed', download: null }); });
        const d = s.view.download;
        throw new Soft(`The browser is still downloading for its first use (${mb(d?.received ?? 0)} of ${mb(d?.total ?? installer.bytes(['chromium']))} MB). Nothing was opened yet: call browser_open again in a moment.`);
      }
    }
    this.patch(s, { phase: 'starting', target: 'page', download: null });
    const dir = this.opts.host.artifactsDir(s.key.cardId);
    await sweepDownloads(dir, this.now());
    const page = await this.chromium.session({
      downloadsDir: path.join(dir, DOWNLOADS_DIR),
      mayNavigate: (url) => gatePageNavigation(this.level(s), url, this.navigationContext(s)),
    });
    if (s.stopped || this.closed) { await page.close(); throw new Error(STOPPED); }
    s.page = page;
    s.active = 'page';
    this.bind(s, page.surface);
    await this.syncWatch(s);
    return page;
  }

  /** Saves what a closing surface was still recording as evidence. */
  private async keepRecording(s: Session, file: string | null): Promise<void> {
    if (file === null) return;
    await noteEvidence(this.opts.host.artifactsDir(s.key.cardId), file, undefined);
    this.opts.host.artifactsChanged(s.key.cardId);
  }

  private async closePage(s: Session): Promise<void> {
    const page = s.page;
    if (!page) return;
    s.page = null;
    if (s.active === 'page') s.active = s.app ? 'app' : null;
    await this.keepRecording(s, await page.close().catch(() => null));
  }

  private async closeApp(s: Session): Promise<void> {
    const app = s.app;
    const scratch = s.appScratch;
    if (!app) return;
    s.app = null;
    s.appScratch = null;
    if (s.active === 'app') s.active = s.page ? 'page' : null;
    await this.keepRecording(s, await app.close().catch(() => null));
    if (scratch) await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }

  private async closeAll(s: Session): Promise<void> {
    if (s.quiet) clearTimeout(s.quiet);
    await this.closePage(s);
    await this.closeApp(s);
  }

  // ── The tools ───────────────────────────────────────────────────────────────────────────

  private ops(s: Session): SessionOps {
    const host = this.opts.host;
    const dir = () => host.artifactsDir(s.key.cardId);
    const saved = (file: string) => { host.artifactsChanged(s.key.cardId); return file; };
    const join = (...parts: (string | false | null | undefined)[]): string => parts.filter((p): p is string => typeof p === 'string' && p !== '').join('\n');

    const startRecording = async (surface: Surface, name: string | undefined): Promise<string> => {
      await this.opts.installer.ensure('ffmpeg');
      const file = await evidencePath(dir(), name, surface.target === 'app' ? 'app-recording' : 'recording', 'webm');
      await surface.startRecording(file);
      this.patch(s, { recording: true });
      return file;
    };
    const stopRecording = async (surface: Surface, caption: string | undefined): Promise<string | null> => {
      const file = await surface.stopRecording();
      this.patch(s, { recording: false });
      if (file === null) return null;
      await noteEvidence(dir(), file, caption);
      return saved(file);
    };

    const launch = async (o: { build: AppBuild; checkout?: string | undefined; fixture: Parameters<SessionOps['appLaunch']>[0]['fixture'] }): Promise<AppInstance> => {
      const checkout = o.build === 'installed' ? null : path.resolve(o.checkout ?? s.key.cwd);
      const [realCheckout, realCwd] = await Promise.all([checkout === null ? null : fs.realpath(checkout).catch(() => checkout), fs.realpath(s.key.cwd).catch(() => s.key.cwd)]);
      await this.decide(s, gateLaunch(this.level(s), o.build, realCheckout, realCwd), 'The owner did not allow launching that build.');
      await this.closeApp(s);
      const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-canvas-verify-'));
      const spec = launchSpec(o.build, realCheckout, o.fixture, { env: this.opts.env ?? process.env, scratch, ...(this.opts.installedApp ? { installed: this.opts.installedApp } : {}) });
      this.patch(s, { phase: 'starting', target: 'app', app: { version: null, build: o.build }, url: null, title: null });
      let app: AppInstance;
      try {
        app = await AppInstance.launch(await this.opts.playwright(), spec);
      } catch (err) {
        await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
        this.patch(s, { phase: s.page ? 'idle' : 'closed', app: null, target: s.page ? 'page' : null });
        throw err;
      }
      if (s.stopped || this.closed) { await app.close(); await fs.rm(scratch, { recursive: true, force: true }).catch(() => {}); throw new Error(STOPPED); }
      s.app = app;
      s.appScratch = scratch;
      s.active = 'app';
      this.bind(s, app.surface);
      this.patch(s, { app: { version: app.version, build: o.build } });
      await this.syncWatch(s);
      return app;
    };
    const cards = async (app: AppInstance): Promise<number> => {
      const list = app.surface.current.locator('article.card');
      await list.first().waitFor({ state: 'visible', timeout: 25_000 }).catch(() => {});
      return list.count().catch(() => 0);
    };
    const launched = (app: AppInstance, o: { build: AppBuild; fixture: string }, n: number): string =>
      `Agent canvas ${app.version ?? '(version unknown)'} (${o.build} build) is running as a separate demo instance: fixture "${o.fixture}", hidden, throwaway profile, pid ${app.pid ?? '?'}. It drew ${n} session card${n === 1 ? '' : 's'}. The owner's running app was not touched.`;

    return {
      open: async (raw) => {
        const parsed = parseAddress(raw);
        if (!parsed.ok) throw new Error(parsed.reason);
        const url = parsed.url;
        const ctx = this.navigationContext(s);
        const verdict = gateNavigation(this.level(s), url, ctx);
        const always = await this.decide(s, verdict, `The owner did not allow opening ${url.host}. Do not try another way to reach it.`);
        if (always && verdict.kind === 'ask' && verdict.remember) s.allowedHosts.add(verdict.remember);
        const page = await this.ensurePage(s);
        // What the owner approved, or the task names, may redirect; a loopback address may not carry the browser off this Mac.
        const approved = verdict.kind === 'ask' || ctx.task.has(url.hostname.toLowerCase()) || this.level(s) === 'turbo';
        let status: number | null = null;
        let stopped: string | null = null;
        await this.act(s, page.surface, 'open', `Opened ${url.host}${url.pathname === '/' ? '' : url.pathname}`.slice(0, 120), async () => { ({ status, stopped } = await page.open(url.href, approved)); });
        if (stopped !== null) {
          page.surface.blocked.splice(0);
          throw new Error(`${url.href} redirected to ${stopped}, which is not approved for this session, so it was not shown. If the task needs that site, open it with browser_open (the owner may be asked).`);
        }
        return join(`Opened ${url.href}${status !== null && status >= 400 ? ` (the server answered ${status})` : ''}.`, await this.facts(s, page.surface),
          'The owner sees this page live. Read it with browser_read before acting on it.');
      },
      click: async (target, elTarget, o) => {
        const surface = this.surfaceFor(s, target);
        await this.act(s, surface, 'click', o.double ? 'Double-clicked' : 'Clicked', () => surface.click(elTarget, o));
        return join(`Clicked ${describeTarget(elTarget)}.`, await this.facts(s, surface));
      },
      type: async (target, elTarget, text, o) => {
        const surface = this.surfaceFor(s, target);
        await this.act(s, surface, 'type', 'Typed in', () => surface.type(elTarget, text, o));
        return join(`Typed ${text.length} character${text.length === 1 ? '' : 's'} into ${describeTarget(elTarget)}${o.submit ? ' and pressed Enter' : ''}.`, await this.facts(s, surface));
      },
      press: async (target, key, elTarget) => {
        const surface = this.surfaceFor(s, target);
        await this.act(s, surface, 'press', `Pressed ${key}`, () => surface.press(key, elTarget));
        return join(`Pressed ${key}.`, await this.facts(s, surface));
      },
      wait: async (target, w) => {
        const surface = this.surfaceFor(s, target);
        let said = '';
        await this.act(s, surface, 'wait', 'Waiting', async () => { said = await surface.waitFor(w); });
        return join(said, await this.facts(s, surface));
      },
      read: async (target, mode, selector) => {
        const surface = this.surfaceFor(s, target);
        let text = '';
        await this.act(s, surface, 'read', mode === 'console' ? 'Read the console' : 'Read the page', async () => { text = await surface.read(mode, selector); });
        const source = surface.target === 'app' ? `Agent canvas ${s.app?.version ?? ''} (separate demo instance)` : surface.url();
        return join(mode === 'snapshot' && selector === undefined ? 'The page as an accessibility snapshot. `[ref=e12]` names an element: pass it as `ref` to browser_click, browser_type and the others. Refs are from this read; read again after the page changes.' : null,
          pageContent(source, text), await this.facts(s, surface));
      },
      screenshot: async (target, o) => {
        const surface = this.surfaceFor(s, target);
        const file = await evidencePath(dir(), o.name, surface.target === 'app' ? 'app' : 'page', 'png');
        await this.act(s, surface, 'screenshot', 'Took a screenshot', () => surface.screenshot(file, { fullPage: o.fullPage, target: o.el }));
        await noteEvidence(dir(), file, o.caption);
        saved(file);
        return join(`Saved the screenshot to ${file}`, 'It shows in this session\'s Walkthrough by itself. Read the file to look at it.', await this.facts(s, surface));
      },
      record: async (target, action, o) => {
        const surface = this.surfaceFor(s, target);
        if (action === 'start') {
          let file = '';
          await this.act(s, surface, 'record', 'Started recording', async () => { file = await startRecording(surface, o.name); });
          return `Recording into ${file}. Do the steps to show, then call browser_record with action "stop".`;
        }
        let file: string | null = null;
        await this.act(s, surface, 'record', 'Stopped recording', async () => { file = await stopRecording(surface, o.caption); });
        return file === null ? 'No recording was running.' : `Saved the recording to ${file}\nIt shows in this session's Walkthrough by itself.`;
      },
      evaluate: async (target, script) => {
        const surface = this.surfaceFor(s, target);
        const verdict = gateScript(this.level(s), s.key.provider, surface.target === 'app' ? 'about:agent-canvas' : surface.url(), script, s.allowedScripts);
        const always = await this.decide(s, verdict, 'The owner did not allow running that script.');
        if (always && verdict.kind === 'ask' && verdict.remember) s.allowedScripts.add(verdict.remember);
        let out = '';
        await this.act(s, surface, 'evaluate', 'Ran a script', async () => { out = await surface.evaluate(script); });
        return join('The script\'s result:', pageContent(surface.target === 'app' ? 'Agent canvas (separate demo instance)' : surface.url(), out), await this.facts(s, surface));
      },
      upload: async (target, elTarget, files) => {
        const surface = this.surfaceFor(s, target);
        const roots = await Promise.all([s.key.cwd, dir()].map((r) => fs.realpath(r).catch(() => path.resolve(r))));
        const real: string[] = [];
        for (const f of files) {
          if (!path.isAbsolute(f)) throw new Error(`${f} is not an absolute path.`);
          const r = await fs.realpath(f).catch(() => null);
          if (r === null) throw new Error(`${f} does not exist.`);
          if (!insideRoots(r, roots)) throw new Error(`${f} is outside this session's folder (${s.key.cwd}) and its artifacts folder: only files from there can be uploaded.`);
          real.push(r);
        }
        await this.act(s, surface, 'upload', `Chose ${real.length} file${real.length === 1 ? '' : 's'} for`, () => surface.upload(elTarget, real));
        return join(`Set ${real.length} file${real.length === 1 ? '' : 's'} on ${describeTarget(elTarget)}.`, await this.facts(s, surface));
      },
      resize: async (target, width, height) => {
        const surface = this.surfaceFor(s, target);
        let now = { width, height };
        await this.act(s, surface, 'resize', `Resized to ${width} × ${height}`, async () => { now = await surface.resize(width, height); });
        const exact = now.width === width && now.height === height;
        return join(`The ${surface.target === 'app' ? 'window' : 'page'} is now ${now.width} × ${now.height}.${exact ? '' : ` It did not take ${width} × ${height} (the app's window has a minimum size).`}`,
          surface.recording ? 'The recording that is running keeps the size it began with.' : null, await this.facts(s, surface));
      },
      close: async () => {
        if (!s.page) return 'No browser was open.';
        const recording = s.page.surface.recording;
        await this.closePage(s);
        this.patch(s, { phase: s.app ? 'idle' : 'closed', recording: false });
        await this.refresh(s);
        return `Closed the browser; its profile is gone.${recording ? ' The recording that was running was saved in the artifacts folder.' : ''}`;
      },
      walkthrough: async (w) => {
        const { file, manifest } = await writeWalkthrough(dir(), { ...w, version: w.version ?? s.app?.version ?? undefined }, host.sessionName(s.key.cardId) ?? 'Browser verification');
        saved(file);
        return `Wrote the walkthrough "${manifest.title}" (${manifest.checks.length} check${manifest.checks.length === 1 ? '' : 's'}, ${manifest.media.length} screenshot${manifest.media.length === 1 ? '' : 's'} and recording${manifest.media.length === 1 ? '' : 's'}) to ${file}. It shows on the session's card and in its Walkthrough.`;
      },
      appLaunch: async (o) => {
        let app!: AppInstance;
        let n = 0;
        await this.act(s, null, 'launch', `Starting Agent canvas (${o.build} build)`, async () => { app = await launch(o); n = await cards(app); });
        return join(launched(app, o, n), 'Drive it with the browser_* tools (target "app"): browser_read for a snapshot, browser_click, browser_screenshot, browser_record. End it with app_close.');
      },
      appClose: async () => {
        if (!s.app) return 'No Agent canvas instance was running.';
        const pid = s.app.pid;
        await this.closeApp(s);
        this.patch(s, { phase: s.page ? 'idle' : 'closed', app: null, recording: false });
        await this.refresh(s);
        return `Ended the Agent canvas instance this session started (pid ${pid ?? '?'}) and removed its throwaway profile.`;
      },
      appVerify: async (o) => {
        const label = `Agent canvas ${o.build} build starts as a separate instance`;
        let app: AppInstance | null = null;
        const lines: string[] = [];
        try {
          let n = 0;
          await this.act(s, null, 'launch', `Starting Agent canvas (${o.build} build)`, async () => { app = await launch(o); n = await cards(app); });
          const running = app!;
          lines.push(launched(running, o, n));
          if (n === 0) throw new Error('The canvas drew no session cards within 25 seconds.');
          if (o.record) await this.act(s, running.surface, 'record', 'Started recording', async () => { await startRecording(running.surface, `app-${running.version ?? o.build}`); });
          if (o.open !== undefined) {
            const id = o.open;
            await this.act(s, running.surface, 'click', 'Opened the card', () => running.surface.click({ selector: `.card[data-card-id="${id.replace(/["\\]/g, '')}"]` }));
            await running.surface.waitFor({ ms: 900 });
          }
          const shot = await evidencePath(dir(), `app-${running.version ?? o.build}${o.open ? `-${o.open}` : '-canvas'}`, 'app', 'png');
          await this.act(s, running.surface, 'screenshot', 'Took a screenshot', () => running.surface.screenshot(shot));
          await noteEvidence(dir(), shot, o.caption ?? `Agent canvas ${running.version ?? ''} (${o.build} build, separate demo instance, fixture "${o.fixture}")${o.open ? `: ${o.open} open` : ''}`);
          lines.push(`Screenshot: ${shot}`);
          if (o.record) {
            const video = await stopRecording(running.surface, `Agent canvas ${running.version ?? ''} (${o.build} build): the verification run`);
            if (video) lines.push(`Recording: ${video}`);
          }
          const { file } = await writeWalkthrough(dir(), {
            version: running.version ?? undefined,
            checks: [{ label, status: 'pass', detail: `Version ${running.version ?? 'unknown'}, ${n} cards drawn, fixture "${o.fixture}"${o.build === 'installed' ? '' : `; a ${o.build} build, not the installed app`}` }],
          }, host.sessionName(s.key.cardId) ?? 'Verification in Agent canvas');
          saved(file);
          lines.push(`Walkthrough: ${file} (version ${running.version ?? 'unknown'}, check passed).`);
        } catch (err) {
          if (!s.stopped) {
            await writeWalkthrough(dir(), { checks: [{ label, status: 'fail', detail: explain(err).slice(0, 480) }] }, host.sessionName(s.key.cardId) ?? 'Verification in Agent canvas').then(({ file }) => saved(file), () => {});
          }
          throw err;
        } finally {
          await this.closeApp(s);
          if (!s.stopped) { this.patch(s, { phase: s.page ? 'idle' : 'closed', app: null, recording: false }); await this.refresh(s); }
        }
        lines.push('The instance was ended and its throwaway profile removed.');
        return lines.join('\n');
      },
    };
  }
}

/** Not a failure: something the agent should simply do again shortly (the download is running). */
class Soft extends Error {}
