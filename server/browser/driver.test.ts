import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { chromiumLaunchOptions, ChromiumHost, contextOptions, describeTarget, PAGE_VIEWPORT, playwrightLoader, type PageSession } from './driver.ts';
import { BrowserInstaller } from './install.ts';
import { fixtureSite, TEST_BROWSER_DIR, testBrowserReady, type FixtureSite } from './testBrowser.ts';

describe('how the agent\'s Chromium is started', () => {
  it('is the pinned program, headless, with a profile of its own and no keychain', () => {
    const o = chromiumLaunchOptions('/data/browser/chromium_headless_shell-1255/chrome-headless-shell') as Record<string, unknown>;
    expect(o.executablePath).toBe('/data/browser/chromium_headless_shell-1255/chrome-headless-shell');
    expect(o.headless).toBe(true);
    // Never the owner's Chrome, their profile folder, or a browser that is already running.
    for (const key of ['channel', 'userDataDir', 'cdpUrl', 'wsEndpoint', 'env', 'proxy']) expect(o[key], key).toBeUndefined();
    const args = o.args as string[];
    expect(args).toContain('--use-mock-keychain');
    expect(args).toContain('--password-store=basic');
    expect(args.some((a) => /user-data-dir|profile-directory|remote-debugging|load-extension/.test(a))).toBe(false);
    // The app keeps its own signal handling.
    expect([o.handleSIGINT, o.handleSIGTERM, o.handleSIGHUP]).toEqual([false, false, false]);
  });

  it('gives a session an empty context: no stored state, no permissions', () => {
    const o = contextOptions() as Record<string, unknown>;
    expect(o.storageState).toBeUndefined();
    expect(o.httpCredentials).toBeUndefined();
    expect(o.permissions).toEqual([]);
    expect(o.viewport).toEqual(PAGE_VIEWPORT);
  });

  it('names an element as the agent named it', () => {
    expect(describeTarget({ ref: 'e12' })).toBe('element e12');
    expect(describeTarget({ selector: '#n' })).toBe('`#n`');
    expect(describeTarget({ text: 'Greet' })).toBe('"Greet"');
    expect(describeTarget({})).toBe('the page');
  });
});

// The pinned Chromium, when the tests' copy is there (testBrowser.ts says how it gets there).
describe.skipIf(!testBrowserReady())('a session\'s page, in the real Chromium', { timeout: 45_000 }, () => {
  const installer = new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false });
  const host = new ChromiumHost(playwrightLoader(TEST_BROWSER_DIR), () => installer.ensure('chromium'));
  let site: FixtureSite;
  let downloads = '';
  const open: PageSession[] = [];

  /** A session where only the site's `localhost` name is this session's; 127.0.0.1 stands for "another site". */
  const session = async (mayNavigate: (url: URL) => boolean = (u) => u.hostname === 'localhost'): Promise<PageSession> => {
    const s = await host.session({ mayNavigate, downloadsDir: downloads });
    open.push(s);
    return s;
  };

  beforeAll(async () => {
    site = await fixtureSite();
    downloads = await fs.mkdtemp(path.join(os.tmpdir(), 'acb-dl-'));
  });
  afterEach(async () => { for (const s of open.splice(0)) await s.close(); });
  afterAll(async () => {
    await host.shutdown();
    await site.close();
    await fs.rm(downloads, { recursive: true, force: true });
  });

  it('starts with an empty profile, and shares nothing with another session or a later one', async () => {
    const a = await session();
    expect(await a.cookieCount()).toBe(0);
    site.cookies.length = 0;
    await a.open(site.url('/', 'localhost'), false);
    await a.open(site.url('/second', 'localhost'), false);
    expect(site.cookies.filter((c) => c.path === '/')[0]!.cookie).toBeNull();
    expect(site.cookies.find((c) => c.path === '/second')!.cookie).toBe('visit=1');     // its own cookie comes back to it
    expect(await a.cookieCount()).toBe(1);
    await a.surface.evaluate('localStorage.setItem("k", "a")');

    const b = await session();
    site.cookies.length = 0;
    await b.open(site.url('/second', 'localhost'), false);
    expect(site.cookies.find((c) => c.path === '/second')!.cookie).toBeNull();          // the other session's cookie is not sent
    expect(await b.surface.evaluate('localStorage.getItem("k")')).toBe('null');

    await a.close();
    const c = await session();
    expect(await c.cookieCount()).toBe(0);
    site.cookies.length = 0;
    await c.open(site.url('/second', 'localhost'), false);
    expect(site.cookies.find((x) => x.path === '/second')!.cookie).toBeNull();          // a closed profile is gone
    expect(await c.surface.evaluate('localStorage.getItem("k")')).toBe('null');
  });

  it('stops a navigation the page starts to an address that is not allowed, and stays where it is', async () => {
    const s = await session();
    await s.open(site.url('/', 'localhost'), false);
    await s.surface.click({ selector: '#out-link' });
    await s.surface.waitFor({ ms: 300 });
    expect(s.surface.blocked).toEqual(['https://outside.invalid/landing']);
    expect(s.surface.url()).toBe(site.url('/', 'localhost'));
    expect(await s.surface.read('text', 'h1')).toBe('Hello');
    // A script moving the page is stopped the same way.
    await s.surface.evaluate(`location.href = ${JSON.stringify(site.url('/second', '127.0.0.1'))}`).catch(() => {});
    await s.surface.waitFor({ ms: 300 });
    expect(s.surface.blocked).toHaveLength(2);
    expect(new URL(s.surface.url()).hostname).toBe('localhost');
  });

  it('takes the page off a redirect that left the allowed site, unless the owner approved the navigation', async () => {
    const s = await session();
    const away = site.url(`/redirect?to=${encodeURIComponent(site.url('/second', '127.0.0.1'))}`, 'localhost');
    // The approved open immediately follows the guard's blank navigation.
    for (let i = 0; i < 4; i++) {
      const attempt = await session();
      expect((await attempt.open(away, false)).stopped).toBe(site.url('/second', '127.0.0.1'));
      expect((await attempt.open(away, true)).stopped).toBeNull();
      expect(attempt.surface.url()).toBe(site.url('/second', '127.0.0.1'));
    }
    const r = await s.open(away, false);
    expect(r.stopped).toBe(site.url('/second', '127.0.0.1'));
    expect(s.surface.url()).toBe('about:blank');

    // Approved (the owner said yes, or the task names it): the redirect is followed, and the page may stay.
    const ok = await s.open(away, true);
    expect(ok.stopped).toBeNull();
    expect(s.surface.url()).toBe(site.url('/second', '127.0.0.1'));
    expect(await s.enforce()).toBeNull();
    expect(await s.surface.read('text', 'h1')).toBe('Second page');
  });

  it('declines a page\'s question, keeps its download in the session\'s folder and notes what it logged', async () => {
    const s = await session();
    const { status } = await s.open(site.url('/', 'localhost'), false);
    expect(status).toBe(200);
    await s.surface.click({ selector: '#ask' });
    expect(await s.surface.read('text', '#answer')).toBe('false');
    expect(s.surface.dialogs).toEqual(['confirm: Delete everything?']);

    await s.surface.click({ selector: '#dl' });
    await expect.poll(() => s.surface.downloads.length, { timeout: 10_000 }).toBe(1);
    const file = s.surface.downloads[0]!;
    expect(path.dirname(file)).toBe(downloads);
    expect(file.endsWith('-report.txt')).toBe(true);
    expect(await fs.readFile(file, 'utf8')).toBe('the report');

    await s.surface.evaluate('console.error("broken thing"); console.log("fine")');
    expect(await s.surface.read('console')).toBe('[error] broken thing');
    expect((await s.open(site.url('/missing', 'localhost'), false)).status).toBe(404);
  });

  it('reads the page as a snapshot whose refs name elements, and acts on them', async () => {
    const s = await session();
    await s.open(site.url('/', 'localhost'), false);
    const snapshot = await s.surface.read('snapshot');
    const ref = /textbox "Name" \[ref=(e\d+)\]/.exec(snapshot)?.[1];
    expect(ref, snapshot).toBeTruthy();
    const typed = await s.surface.type({ ref }, 'Ada');
    expect(typed.name).toBe('Name');
    expect(typed.point!.x).toBeGreaterThan(0);
    expect(typed.box!.w).toBeGreaterThan(0);
    const clicked = await s.surface.click({ text: 'Greet' });
    expect(clicked.name).toBe('Greet');
    expect(await s.surface.waitFor({ text: 'Hi Ada' })).toBe('"Hi Ada" is there.');
    expect(await s.surface.evaluate('document.title')).toBe('"Fixture"');
    expect(await s.surface.evaluate('const n = 2; return n * 21;')).toBe('42');
    await expect(s.surface.click({})).rejects.toThrow(/Name the element/);
  });

  it('ends the shared Chromium when its last session closes', async () => {
    const a = await session();
    const b = await session();
    expect(host.running()).toBe(true);
    await a.close();
    expect(host.running()).toBe(true);
    await b.close();
    expect(host.running()).toBe(false);
    // And starts it again for the next one.
    const c = await session();
    expect(await c.cookieCount()).toBe(0);
  });
});
