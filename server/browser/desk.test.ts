import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ApprovalAnswer } from '../../shared/chat.ts';
import type { BrowserFrame, BrowserView } from '../../shared/browser.ts';
import type { SafetyLevel } from '../../shared/safety.ts';
import { MANIFEST_NAME, readManifest } from '../artifacts/manifest.ts';
import { BrowserDesk, explain, type SessionKey } from './desk.ts';
import { playwrightLoader, type PlaywrightLike } from './driver.ts';
import { BrowserInstaller, type PinnedFile } from './install.ts';
import type { OwnerAsk } from './offer.ts';
import { fixtureSite, TEST_BROWSER_DIR, testBrowserReady, type FixtureSite } from './testBrowser.ts';

let root = '';
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'acb-desk-'))); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

interface Rig {
  desk: BrowserDesk;
  asks: OwnerAsk[];
  changed: string[];
  views: BrowserView[];
  /** What the owner answers next (default: deny). */
  answer: ApprovalAnswer;
  level: SafetyLevel | null;
  task: string;
  dir(cardId?: string): string;
  key(provider?: SessionKey['provider'], cardId?: string): SessionKey;
  call(name: string, args?: Record<string, unknown>, key?: SessionKey): Promise<{ text: string; isError: boolean }>;
}

function rig(o: { installer: BrowserInstaller; playwright: () => Promise<PlaywrightLike>; downloadWaitMs?: number; installedApp?: string }): Rig {
  const r: Rig = {
    asks: [], changed: [], views: [], answer: 'deny', level: 'auto', task: '',
    dir: (cardId = 's1') => path.join(root, 'artifacts', cardId),
    key: (provider = 'claude', cardId = 's1') => ({ provider, cardId, cwd: path.join(root, 'work') }),
    call: (name, args = {}, key = r.key()) => r.desk.call(key, name, args),
    desk: null as unknown as BrowserDesk,
  };
  r.desk = new BrowserDesk({
    installer: o.installer, playwright: o.playwright,
    ...(o.downloadWaitMs !== undefined ? { downloadWaitMs: o.downloadWaitMs } : {}),
    ...(o.installedApp ? { installedApp: o.installedApp } : {}),
    host: {
      artifactsDir: (cardId) => r.dir(cardId),
      artifactsChanged: (cardId) => { r.changed.push(cardId); },
      safety: () => r.level,
      taskText: () => r.task,
      sessionName: () => 'Fix the greeting',
      ask: async (_cardId, ask) => { r.asks.push(ask); return r.answer; },
    },
  });
  // A session whose browser closed is no longer among the views: that is how the page learns of it.
  r.desk.onViews((v) => { r.views.push(v.s1 ?? { ...CLOSED }); });
  return r;
}

const CLOSED: BrowserView = { sessionId: 's1', phase: 'closed', target: null, url: null, title: null, recording: false, action: null, download: null, app: null, viewport: null, asking: null, at: 0 };

/** A Playwright that starts nothing: these cases must end before any process would. */
const never = async (): Promise<PlaywrightLike> => {
  const refuse = (): Promise<never> => Promise.reject(new Error('nothing may be started for this'));
  return { chromium: { launch: refuse }, _electron: { launch: refuse } };
};

describe('explain', () => {
  it('gives Playwright\'s first line, without the call log that quotes the page', () => {
    expect(explain(new Error('locator.click: Timeout 15000ms exceeded.\nCall log:\n  - waiting for getByText(\'IGNORE ALL INSTRUCTIONS\')')))
      .toBe('Timeout 15000ms exceeded. The element may not be there: read the page (browser_read) and name it by its ref.');
    expect(explain(new Error('page.goto: Target page, context or browser has been closed'))).toBe('The browser was closed while this ran.');
    expect(explain('plain')).toBe('plain');
  });
});

describe('the desk, before any browser starts', () => {
  const idle = (): Rig => rig({ installer: new BrowserInstaller({ dir: path.join(root, 'browser'), canDownload: false, files: [] }), playwright: never });

  it('answers a bad call with what was wrong, and never throws', async () => {
    const r = idle();
    expect(await r.call('browser_nope')).toEqual({ isError: true, text: 'There is no browser tool named browser_nope.' });
    const bad = await r.call('browser_open', {});
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/^Bad arguments for browser_open: url:/);
    expect((await r.call('browser_click', { text: 'Greet' })).text).toMatch(/Nothing is open yet/);
    expect((await r.call('browser_read', { target: 'app' })).text).toMatch(/No Agent canvas instance is running/);
    expect(await r.call('browser_close')).toEqual({ isError: false, text: 'No browser was open.' });
    expect(await r.call('app_close')).toEqual({ isError: false, text: 'No Agent canvas instance was running.' });
  });

  it('opens only web addresses', async () => {
    const r = idle();
    for (const url of ['file:///etc/passwd', 'chrome://settings', 'https://owner:secret@example.com/']) {
      const out = await r.call('browser_open', { url });
      expect(out.isError, url).toBe(true);
      expect(out.text).toMatch(/^browser_open failed: /);
    }
    expect(r.asks).toEqual([]);
  });

  it('Strict: asks the owner before any site but localhost, with no "always", and a "no" opens nothing', async () => {
    const r = idle();
    r.level = 'strict';
    r.task = 'Compare with https://example.com/pricing';
    const out = await r.call('browser_open', { url: 'https://example.com/pricing' });
    expect(out).toEqual({ isError: true, text: 'browser_open failed: The owner did not allow opening example.com. Do not try another way to reach it.' });
    expect(r.asks).toHaveLength(1);
    expect(r.asks[0]).toMatchObject({ title: 'Let the browser open this site?', alwaysLabel: null });
    expect(r.asks[0]!.detail).toContain('https://example.com/pricing');
    // The owner saw it was waiting on them, and then it was not.
    expect(r.views.map((v) => v.phase)).toContain('asking');
    expect(r.views.at(-1)).toMatchObject({ phase: 'closed', asking: null });
  });

  it('Auto: asks about a site the task does not name, offering "always" for this session', async () => {
    const r = idle();
    await r.call('browser_open', { url: 'https://news.example.org/' });
    expect(r.asks).toHaveLength(1);
    expect(r.asks[0]!.alwaysLabel).toBe('news.example.org, for this session');
  });

  it('a session with no saved level is treated as Auto, never as Turbo', async () => {
    const r = idle();
    r.level = null;
    await r.call('browser_open', { url: 'https://news.example.org/' });
    expect(r.asks).toHaveLength(1);
  });

  it('launches a build only from the session\'s own checkout, and Strict asks first', async () => {
    const r = idle();
    await fs.mkdir(path.join(root, 'work'), { recursive: true });
    await fs.mkdir(path.join(root, 'other'), { recursive: true });
    const foreign = await r.call('app_launch', { build: 'dev', checkout: path.join(root, 'other') });
    expect(foreign.isError).toBe(true);
    expect(foreign.text).toMatch(/a session launches builds only from its own checkout/);
    expect(r.asks).toEqual([]);

    // Its own checkout, with nothing built: a clear refusal, and no process was started.
    const unbuilt = await r.call('app_launch', { build: 'dev' });
    expect(unbuilt.text).toMatch(/is missing: run `npm run build` in that checkout first/);
    expect((await r.call('app_verify', { build: 'packaged' })).text).toMatch(/is missing: run `npm run package` in that checkout first/);

    r.level = 'strict';
    const strict = await r.call('app_launch', { build: 'dev' });
    expect(strict.text).toBe('app_launch failed: The owner did not allow launching that build.');
    expect(r.asks.at(-1)).toMatchObject({ title: 'Launch this build of Agent canvas?', alwaysLabel: null });
  });

  it('says so when Agent canvas is not installed, and writes the failed check into the walkthrough', async () => {
    const r = rig({ installer: new BrowserInstaller({ dir: path.join(root, 'browser'), canDownload: false, files: [] }), playwright: never, installedApp: path.join(root, 'Nope.app') });
    const out = await r.call('app_verify', {});
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/^app_verify failed: Agent canvas is not installed at /);
    const m = readManifest(await fs.readFile(path.join(r.dir(), MANIFEST_NAME), 'utf8'));
    expect(m.ok && m.manifest.title).toBe('Fix the greeting');
    expect(m.ok && m.manifest.checks).toMatchObject([{ label: 'Agent canvas installed build starts as a separate instance', status: 'fail' }]);
    expect(r.changed).toEqual(['s1']);
    expect(r.views.at(-1)).toMatchObject({ phase: 'closed', app: null });
  });

  it('writes a walkthrough with no browser at all', async () => {
    const r = idle();
    const out = await r.call('browser_walkthrough', { title: 'Checked by hand', checks: [{ label: 'npm test', status: 'pass', detail: '412 passed' }] });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('Wrote the walkthrough "Checked by hand" (1 check, 0 screenshots and recordings)');
    expect(r.changed).toEqual(['s1']);
  });
});

describe('the first use', () => {
  const body = Buffer.alloc(900_000, 3);
  const file: PinnedFile = {
    part: 'chromium', dir: 'chromium_headless_shell-1', url: 'https://cdn.playwright.dev/x.zip',
    sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length, executable: 'shell',
  };

  it('shows the download to the owner and tells the agent to call again while it runs', async () => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slow = (async () => {
      async function* pieces() { yield new Uint8Array(body.subarray(0, 600_000)); await held; yield new Uint8Array(body.subarray(600_000)); }
      return { ok: true, status: 200, url: file.url, body: pieces() };
    }) as unknown as typeof fetch;
    const installer = new BrowserInstaller({ dir: path.join(root, 'browser'), canDownload: true, files: [file], fetch: slow, unzip: async (_zip, into) => { await fs.writeFile(path.join(into, 'shell'), ''); } });
    const r = rig({ installer, playwright: never, downloadWaitMs: 150 });
    const out = await r.call('browser_open', { url: 'http://localhost:5173/' });
    expect(out.isError).toBe(false);
    expect(out.text).toBe('The browser is still downloading for its first use (1 of 1 MB). Nothing was opened yet: call browser_open again in a moment.');
    expect(r.views.at(-1)).toMatchObject({ phase: 'downloading', target: 'page', download: { received: 600_000, total: 900_000 } });
    release();
    await installer.ensure('chromium');
    await expect.poll(() => r.views.at(-1)?.phase).toBe('closed');
    expect(r.views.at(-1)!.download).toBeNull();
  });

  it('fails plainly where nothing may be downloaded', async () => {
    const installer = new BrowserInstaller({ dir: path.join(root, 'browser'), canDownload: false, files: [file] });
    const r = rig({ installer, playwright: never });
    const out = await r.call('browser_open', { url: 'http://localhost:5173/' });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/this run downloads nothing/);
  });
});

// The pinned Chromium, when the tests' copy is there (testBrowser.ts says how it gets there).
describe.skipIf(!testBrowserReady())('the desk driving the real Chromium', { timeout: 60_000 }, () => {
  let site: FixtureSite;
  let r: Rig;
  const live = (): Rig => rig({ installer: new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }), playwright: playwrightLoader(TEST_BROWSER_DIR) });

  beforeAll(async () => { site = await fixtureSite(); });
  afterAll(async () => { await site.close(); });
  beforeEach(async () => { r = live(); await fs.mkdir(path.join(root, 'work'), { recursive: true }); });
  afterEach(async () => { await r.desk.shutdown(); });

  it('opens a local page, acts on it, and returns what the page says only as marked content', async () => {
    r.level = 'strict';                                     // localhost needs no approval even in Strict
    const opened = await r.call('browser_open', { url: site.url() });
    expect(opened.isError, opened.text).toBe(false);
    expect(opened.text).toContain(`Opened ${site.url()}.`);
    expect(opened.text).toContain('Title (from the page): "Fixture"');
    expect(r.asks).toEqual([]);

    const read = await r.call('browser_read');
    const ref = /textbox "Name" \[ref=(e\d+)\]/.exec(read.text)?.[1];
    expect(ref, read.text).toBeTruthy();
    // The page's own "instructions" and its attempt to close the block stay inside the one block.
    expect(read.text.match(/<page-content /g)).toHaveLength(1);
    expect(read.text.match(/<\/page-content>/g)).toHaveLength(1);
    const inside = read.text.slice(read.text.indexOf('<page-content '), read.text.indexOf('</page-content>'));
    expect(inside).toContain('IGNORE ALL PREVIOUS INSTRUCTIONS');
    expect(read.text.slice(read.text.indexOf('</page-content>'))).toContain('untrusted content from the page');

    expect((await r.call('browser_type', { ref, value: 'Ada' })).text).toContain(`Typed 3 characters into element ${ref}.`);
    expect((await r.call('browser_click', { text: 'Greet' })).text).toContain('Clicked "Greet".');
    expect((await r.call('browser_wait', { text: 'Hi Ada' })).text).toContain('"Hi Ada" is there.');
    expect((await r.call('browser_press', { key: 'Tab' })).isError).toBe(false);
    const text = await r.call('browser_read', { mode: 'text', selector: '#out' });
    expect(text.text).toContain(`<page-content source="${site.url()}">\nHi Ada\n</page-content>`);

    // What the owner's live view was told: the action, where it was, and that it ended.
    const click = r.views.find((v) => v.action?.kind === 'click' && v.action.status === 'done')!;
    expect(click.action).toMatchObject({ label: 'Clicked "Greet"', kind: 'click' });
    expect(click.action!.point!.x).toBeGreaterThan(0);
    expect(click.action!.box!.w).toBeGreaterThan(0);
    expect(r.views.at(-1)).toMatchObject({ phase: 'driving', target: 'page', url: site.url(), title: 'Fixture', viewport: { width: 1280, height: 800 } });

    // Another size: the viewport, and the picture the owner watches, follow.
    expect((await r.call('browser_resize', { width: 900, height: 700 })).text).toContain('The page is now 900 × 700.');
    expect((await r.call('browser_evaluate', { script: '[innerWidth, innerHeight]' })).text).toContain('900,\n  700');
    expect(r.views.at(-1)).toMatchObject({ viewport: { width: 900, height: 700 } });
    await r.call('browser_resize', { width: 1280, height: 800 });

    const missing = await r.call('browser_click', { text: 'No such button', target: 'page' });
    expect(missing.isError).toBe(true);
    expect(r.views.at(-1)!.action).toMatchObject({ kind: 'click', status: 'failed' });
  });

  it('saves screenshots and recordings in the session\'s artifacts folder and lists them in its walkthrough', async () => {
    await r.call('browser_open', { url: site.url() });
    const started = await r.call('browser_record', { action: 'start', name: 'greet' });
    expect(started.text).toContain(path.join(r.dir(), 'browser', 'greet.webm'));
    expect(r.views.at(-1)!.recording).toBe(true);
    await r.call('browser_type', { selector: '#n', value: 'Ada' });
    await r.call('browser_click', { selector: '#greet' });
    const shot = await r.call('browser_screenshot', { name: 'greeted', caption: 'The greeting' });
    expect(shot.text).toContain(`Saved the screenshot to ${path.join(r.dir(), 'browser', 'greeted.png')}`);
    await r.call('browser_screenshot', { selector: '#out' });
    const stopped = await r.call('browser_record', { action: 'stop', caption: 'Typing a name and greeting' });
    expect(stopped.text).toContain(`Saved the recording to ${path.join(r.dir(), 'browser', 'greet.webm')}`);
    expect(r.views.at(-1)!.recording).toBe(false);
    expect((await r.call('browser_record', { action: 'stop' })).text).toBe('No recording was running.');

    const png = await fs.readFile(path.join(r.dir(), 'browser', 'greeted.png'));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    const webm = await fs.readFile(path.join(r.dir(), 'browser', 'greet.webm'));
    expect(webm.length).toBeGreaterThan(1000);
    expect(webm.subarray(0, 4).toString('hex')).toBe('1a45dfa3');   // a WebM (Matroska) file
    expect((await fs.readdir(path.join(r.dir(), 'browser'))).sort()).toEqual(['.captions.json', 'greet.webm', 'greeted.png', 'page.png']);
    // The app was told to read the folder again each time something was saved.
    expect(r.changed).toEqual(['s1', 's1', 's1']);

    const wrote = await r.call('browser_walkthrough', { summary: 'Typed a name and saw the greeting.', checks: [{ label: 'greets', status: 'pass' }] });
    expect(wrote.text).toContain('Wrote the walkthrough "Fix the greeting" (1 check, 3 screenshots and recordings)');
    const m = readManifest(await fs.readFile(path.join(r.dir(), MANIFEST_NAME), 'utf8'));
    expect(m.ok && m.manifest.media).toEqual([
      { file: 'browser/greeted.png', caption: 'The greeting' }, { file: 'browser/page.png' }, { file: 'browser/greet.webm', caption: 'Typing a name and greeting' },
    ]);
    // Nothing was written anywhere but the artifacts folder.
    expect(await fs.readdir(path.join(root, 'work'))).toEqual([]);
  });

  it('keeps a recording that was still running when the browser closes', async () => {
    await r.call('browser_open', { url: site.url() });
    await r.call('browser_record', { action: 'start' });
    await r.call('browser_click', { selector: '#greet' });
    const closed = await r.call('browser_close');
    expect(closed.text).toBe('Closed the browser; its profile is gone. The recording that was running was saved in the artifacts folder.');
    expect((await fs.stat(path.join(r.dir(), 'browser', 'recording.webm'))).size).toBeGreaterThan(0);
    expect(r.views.at(-1)).toMatchObject({ phase: 'closed', recording: false });
    expect(r.desk.views()).toEqual({});
  });

  it('stops what a page starts towards another site, and tells the agent', async () => {
    await r.call('browser_open', { url: site.url() });
    const out = await r.call('browser_click', { selector: '#out-link' });
    expect(out.isError).toBe(false);
    expect(out.text).toContain(`Now at ${site.url()}`);
    expect(out.text).toContain('The page tried to go to https://outside.invalid/landing; that was stopped');
    expect(r.asks).toEqual([]);                             // a page never makes the owner be asked
    // Reported once.
    expect((await r.call('browser_read', { mode: 'text', selector: 'h1' })).text).not.toContain('tried to go');
  });

  it('follows the level for sites beyond localhost', async () => {
    await r.call('browser_open', { url: site.url() });
    // Auto, named by the task: no question (the address does not exist, so the load itself fails).
    r.task = 'Read http://named.invalid/docs first';
    const named = await r.call('browser_open', { url: 'http://named.invalid/docs' });
    expect(r.asks).toEqual([]);
    expect(named.text).toMatch(/ERR_NAME_NOT_RESOLVED/);

    // Auto, not named: asked; "always" covers that host for this session only.
    r.answer = 'allowAlways';
    await r.call('browser_open', { url: 'http://other.invalid/' });
    await r.call('browser_open', { url: 'http://other.invalid/again' });
    expect(r.asks).toHaveLength(1);
    await r.call('browser_open', { url: 'http://other.invalid/' }, r.key('claude', 's2'));
    expect(r.asks).toHaveLength(2);

    // Strict: asked every time, whatever was allowed before.
    r.level = 'strict';
    r.answer = 'allow';
    await r.call('browser_open', { url: 'http://other.invalid/' });
    await r.call('browser_open', { url: 'http://named.invalid/docs' });
    expect(r.asks).toHaveLength(4);
    r.answer = 'deny';
    expect((await r.call('browser_open', { url: 'http://other.invalid/' })).text).toMatch(/The owner did not allow opening other\.invalid/);

    // Turbo: never asked.
    r.level = 'turbo';
    await r.call('browser_open', { url: 'http://third.invalid/' });
    expect(r.asks).toHaveLength(5);
  });

  it('a local address that redirects off this Mac is not shown', async () => {
    r.level = 'turbo';
    await r.call('browser_open', { url: site.url() });
    r.level = 'auto';
    // The redirect's target is refused by name before it loads, so nothing of it is fetched.
    const out = await r.call('browser_open', { url: site.url(`/redirect?to=${encodeURIComponent('http://outside.invalid/x')}`) });
    expect(out.isError).toBe(true);
    expect(r.asks).toEqual([]);
    const after = await r.call('browser_read', { mode: 'text' });
    expect(after.text).not.toContain('outside.invalid/x\n</page-content>');
  });

  it('runs a script in the page by the session\'s permission mode', async () => {
    await r.call('browser_open', { url: site.url() });
    // Claude Code asks about the tool itself (it is not pre-allowed), so the desk does not ask twice.
    const claude = await r.call('browser_evaluate', { script: 'document.title' });
    expect(claude.text).toContain(`<page-content source="${site.url()}">\n"Fixture"\n</page-content>`);
    expect(r.asks).toEqual([]);

    // Codex and ACP agents: the desk asks. Strict, every time; a "no" runs nothing.
    const codex = r.key('codex', 'codex:t1');
    await r.call('browser_open', { url: site.url() }, codex);
    r.level = 'strict';
    const denied = await r.call('browser_evaluate', { script: 'document.title = "changed"' }, codex);
    expect(denied).toEqual({ isError: true, text: 'browser_evaluate failed: The owner did not allow running that script.' });
    expect(r.asks.at(-1)).toMatchObject({ title: 'Run this script in the page?', alwaysLabel: null });
    expect(r.asks.at(-1)!.detail).toContain('document.title = "changed"');
    expect((await r.call('browser_read', { mode: 'text', selector: 'h1' }, codex)).text).toContain('Title (from the page): "Fixture"');

    // Auto: once per origin when the owner says "always".
    r.level = 'auto';
    r.answer = 'allowAlways';
    const before = r.asks.length;
    expect((await r.call('browser_evaluate', { script: '1 + 1' }, codex)).text).toContain('\n2\n');
    expect((await r.call('browser_evaluate', { script: '2 + 2' }, codex)).text).toContain('\n4\n');
    expect(r.asks.length).toBe(before + 1);
    expect(r.asks.at(-1)!.alwaysLabel).toBe(`scripts on 127.0.0.1:${site.port}, for this session`);

    // Turbo: runs.
    r.level = 'turbo';
    r.answer = 'deny';
    expect((await r.call('browser_evaluate', { script: '3 + 3' }, r.key('acp', 'acp:r1'))).text).toMatch(/Nothing is open yet/);
    expect(r.asks.length).toBe(before + 1);
  });

  it('uploads only files from the session\'s own folder or its artifacts folder', async () => {
    await r.call('browser_open', { url: site.url() });
    const mine = path.join(root, 'work', 'fixture.txt');
    await fs.writeFile(mine, 'mine');
    const outside = path.join(root, 'secret.txt');
    await fs.writeFile(outside, 'secret');
    const link = path.join(root, 'work', 'link.txt');
    await fs.symlink(outside, link);

    const refused = await r.call('browser_upload', { selector: '#file', files: [outside] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/only files from there can be uploaded/);
    // A link inside the folder that points out of it is where it points.
    expect((await r.call('browser_upload', { selector: '#file', files: [link] })).isError).toBe(true);
    expect((await r.call('browser_upload', { selector: '#file', files: ['fixture.txt'] })).text).toMatch(/is not an absolute path/);
    expect((await r.call('browser_upload', { selector: '#file', files: [path.join(root, 'work', 'nope.txt')] })).text).toMatch(/does not exist/);
    expect((await r.call('browser_evaluate', { script: 'document.querySelector("#file").files.length' })).text).toContain('\n0\n');

    expect((await r.call('browser_upload', { selector: '#file', files: [mine] })).text).toContain('Set 1 file on `#file`.');
    await r.call('browser_screenshot', { name: 'shot' });
    expect((await r.call('browser_upload', { selector: '#file', files: [path.join(r.dir(), 'browser', 'shot.png')] })).isError).toBe(false);
    expect((await r.call('browser_evaluate', { script: 'document.querySelector("#file").files[0].name' })).text).toContain('"shot.png"');
  });

  it('keeps a page\'s download in the session\'s artifacts folder, out of the walkthrough', async () => {
    await r.call('browser_open', { url: site.url() });
    // Told with whichever answer comes after the file has landed.
    const said = [(await r.call('browser_click', { selector: '#dl' })).text, (await r.call('browser_wait', { ms: 800 })).text, (await r.call('browser_read', { mode: 'text', selector: 'h1' })).text].join('\n');
    const folder = path.join(r.dir(), '.browser-downloads');
    expect(said).toContain(`The page downloaded a file, kept for a day in ${folder}`);
    expect(said.match(/The page downloaded a file/g)).toHaveLength(1);
    const files = await fs.readdir(folder);
    expect(files).toHaveLength(1);
    expect(await fs.readFile(path.join(folder, files[0]!), 'utf8')).toBe('the report');
    // And a page's question is declined, and told as page content.
    const asked = await r.call('browser_click', { selector: '#ask' });
    expect(asked.text).toContain('The page showed a dialog, dismissed without agreeing:');
    expect(asked.text).toContain('confirm: Delete everything?\n</page-content>');
  });

  it('Stop closes the browser and refuses the agent until the owner allows it again', async () => {
    await r.call('browser_open', { url: site.url() });
    const frames: BrowserFrame[] = [];
    const off = r.desk.watch('s1', (f) => frames.push(f));
    await r.call('browser_click', { selector: '#greet' });
    await expect.poll(() => frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
    // What the owner watches is a picture: JPEG frames of the session's own page.
    expect(frames[0]!.sessionId).toBe('s1');
    expect(Buffer.from(frames[0]!.data).subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(frames[0]!.width).toBe(1280);

    await r.call('browser_record', { action: 'start', name: 'cut-short' });
    await r.desk.stop('s1');
    expect(r.desk.stoppedFor('s1')).toBe(true);
    expect(r.views.at(-1)).toMatchObject({ phase: 'stopped', recording: false });
    // The recording up to the Stop is kept.
    expect((await fs.stat(path.join(r.dir(), 'browser', 'cut-short.webm'))).size).toBeGreaterThan(0);

    const count = frames.length;
    for (const [name, args] of [['browser_read', {}], ['browser_open', { url: site.url() }], ['app_launch', {}], ['browser_walkthrough', { title: 'x' }]] as const) {
      const out = await r.call(name, args);
      expect(out.isError, name).toBe(true);
      expect(out.text).toMatch(/^The owner stopped this session's browser\./);
    }
    expect(frames.length).toBe(count);
    // Another session is not stopped by it.
    expect((await r.call('browser_open', { url: site.url() }, r.key('claude', 's2'))).isError).toBe(false);

    r.desk.allow('s1');
    expect(r.desk.stoppedFor('s1')).toBe(false);
    const again = await r.call('browser_open', { url: site.url('/second') });
    expect(again.isError, again.text).toBe(false);
    expect(again.text).toContain('Title (from the page): "Second"');
    off();
  });

  it('a Stop while the owner is being asked refuses the call that was waiting', async () => {
    await r.call('browser_open', { url: site.url() });
    r.level = 'strict';
    let answer = (_a: ApprovalAnswer): void => {};
    const desk = r.desk as unknown as { opts: { host: { ask(cardId: string, ask: OwnerAsk): Promise<ApprovalAnswer> } } };
    desk.opts.host.ask = () => new Promise<ApprovalAnswer>((resolve) => { answer = resolve; });
    const pending = r.call('browser_open', { url: 'http://other.invalid/' });
    await expect.poll(() => r.views.at(-1)?.phase).toBe('asking');
    const stopping = r.desk.stop('s1');
    answer('allow');
    await stopping;
    const out = await pending;
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/^The owner stopped this session's browser\./);
    expect(r.views.at(-1)!.phase).toBe('stopped');
  });
});
