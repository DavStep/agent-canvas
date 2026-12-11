// The browser agent (server/browser, docs/browser.md), end to end in the built app's demo: a
// session's browser tools reached the way a Codex or ACP session reaches them (the stdio command,
// MCP over the app's socket), driving a local page in the real pinned Chromium; the owner's live
// view with its Stop; a recording and a screenshot showing in the session's Walkthrough with no
// file copied; and a separate instance of the app launched, screenshotted and ended by the tool.
//
// The Chromium is the tests' own copy (server/browser/testBrowser.ts): the app's installer
// downloads it there on the first run (about 107 MB), then it is reused. Screenshots are dev-build
// evidence (the built app's demo, not the installed app).
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureSite, TEST_BROWSER_DIR } from '../server/browser/testBrowser.ts';

const SHOTS = process.env.AGENT_CANVAS_E2E_SHOTS || 'e2e/shots';
const SESSION = 'demo-purchases';

// AGENT_CANVAS_E2E_APP names a packaged build's program to run instead of the dev build (the
// bundle that gets installed: release.noindex/mac-arm64/Agent canvas.app/Contents/MacOS/Agent canvas).
const launch = (): Promise<ElectronApplication> => electron.launch({
  ...(process.env.AGENT_CANVAS_E2E_APP ? { executablePath: process.env.AGENT_CANVAS_E2E_APP, args: ['--demo'] } : { args: ['dist-electron/main.js', '--demo'] }),
  env: { ...process.env, AGENT_CANVAS_HIDDEN: '1', AGENT_CANVAS_DEMO_BROWSER: SESSION, AGENT_CANVAS_BROWSER_DIR: TEST_BROWSER_DIR } as Record<string, string>,
});

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

/** The session's browser tools, as an MCP client over the command the app gives a session. */
class Tools {
  private buffer = '';
  private seq = 0;
  private readonly waiting = new Map<number, (m: { result?: any; error?: any }) => void>();
  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      for (let at = this.buffer.indexOf('\n'); at !== -1; at = this.buffer.indexOf('\n')) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line) as { id: number; result?: any; error?: any };
        this.waiting.get(m.id)?.(m);
        this.waiting.delete(m.id);
      }
    });
  }

  static async connect(app: ElectronApplication): Promise<Tools> {
    const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
    const file = path.join(userData, 'browser-mcp.json');
    await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
    const offer = (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { command: string; args: string[] }>)[SESSION]!;
    const tools = new Tools(spawn(offer.command, offer.args, { stdio: ['pipe', 'pipe', 'pipe'] }));
    const init = await tools.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
    expect(init.result.serverInfo.name).toBe('canvas_browser');
    return tools;
  }

  request(method: string, params?: unknown): Promise<{ result?: any; error?: any }> {
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })}\n`);
    });
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
    const r = await this.request('tools/call', { name, arguments: args });
    return { text: r.result.content[0].text as string, isError: r.result.isError === true };
  }

  /** The first use downloads the browser: the tool says to call again until it is there. */
  async open(url: string): Promise<{ text: string; isError: boolean }> {
    for (;;) {
      const r = await this.call('browser_open', { url });
      if (!/still downloading/.test(r.text)) return r;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  close(): void { this.child.kill('SIGKILL'); }
}

/** The main processes of the installed app that are running now (the owner's own): never touched. */
const installedPids = (): string => {
  try { return execFileSync('/usr/bin/pgrep', ['-f', '/Applications/Agent canvas.app/Contents/MacOS/Agent canvas'], { encoding: 'utf8' }).trim(); } catch { return ''; }
};

async function openChat(page: Page): Promise<void> {
  await expect(page.locator('article.card').first()).toBeVisible();
  await page.locator(`.card[data-card-id="${SESSION}"]`).click();
  await expect(page.locator('.cs-bar')).toBeVisible();
}

test('browser agent: a session drives a local page, the owner watches and stops it, and the recording is in its Walkthrough', async () => {
  test.setTimeout(360_000);
  fs.mkdirSync(SHOTS, { recursive: true });
  const site = await fixtureSite();
  const app = await launch();
  let tools: Tools | null = null;
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openChat(page);
    tools = await Tools.connect(app);

    const listed = await tools.request('tools/list');
    expect((listed.result.tools as { name: string }[]).map((t) => t.name)).toEqual(expect.arrayContaining(['browser_open', 'browser_record', 'app_verify']));

    // The session opens a page on this Mac: no approval is asked for localhost.
    const opened = await tools.open(site.url());
    expect(opened.isError, opened.text).toBe(false);
    expect(opened.text).toContain('Title (from the page): "Fixture"');

    // The owner's side: the chat's Preview toggle says a browser is being driven; opened, the
    // preview shows the Agent browser tab by itself, live.
    const toggle = page.locator('.cs-preview-toggle');
    await expect(toggle).toHaveAttribute('data-driving', 'true', { timeout: 20_000 });
    await expect(toggle).toHaveAttribute('title', /driving a browser/);
    await page.screenshot({ path: `${SHOTS}/browser-toggle-driving.png` });
    await toggle.click();
    const view = page.getByTestId('agent-browser');
    await expect(view).toBeVisible({ timeout: 20_000 });
    await expect(toggle).not.toHaveAttribute('data-driving', 'true');
    await expect(page.locator('#pv-tab-agent')).toHaveAttribute('aria-selected', 'true');
    await expect(view).toHaveAttribute('data-target', 'page');
    await expect(view.getByTestId('agent-browser-status')).toContainText(/driving|browser/i);
    await expect(view).toContainText(`127.0.0.1:${site.port}`);
    const frame = view.getByTestId('agent-browser-frame');
    await expect(frame).toBeVisible();
    await expect(frame).toHaveJSProperty('complete', true);
    expect(await frame.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(600);
    // A picture, never a page: the live view holds no frame, webview or script of the driven page.
    expect(await view.locator('iframe, webview, script').count()).toBe(0);

    // It clicks: the live view says what it did and marks where, as overlays on the picture.
    await tools.call('browser_click', { selector: '#n' });
    await expect(view.getByTestId('agent-browser-caption')).toContainText('Clicked "Name"');
    await expect(view.getByTestId('agent-browser-point')).toHaveCount(1);
    await expect(view.getByTestId('agent-browser-box')).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/browser-live-view-click.png` });

    // It records, types and clicks. A recorded picture carries the driver's own marks.
    expect((await tools.call('browser_record', { action: 'start', name: 'greeting' })).isError).toBe(false);
    await expect(view.getByTestId('agent-browser-recording')).toBeVisible();
    const snapshot = await tools.call('browser_read');
    expect(snapshot.text).toContain('<page-content source=');
    const ref = /textbox "Name"[^\n]*\[ref=(e\d+)\]/.exec(snapshot.text)?.[1];
    expect(ref).toBeTruthy();
    await tools.call('browser_type', { ref, value: 'Ada' });
    const clicked = await tools.call('browser_click', { text: 'Greet' });
    expect(clicked.text).toContain('Clicked "Greet".');
    await expect(view.getByTestId('agent-browser-caption')).toContainText('Clicked "Greet"');
    await expect(view.getByTestId('agent-browser-point')).toHaveCount(0);
    expect((await tools.call('browser_wait', { text: 'Hi Ada' })).isError).toBe(false);
    await page.screenshot({ path: `${SHOTS}/browser-live-view.png` });

    const shot = await tools.call('browser_screenshot', { name: 'greeted', caption: 'The fixture page after greeting Ada (dev build, e2e)' });
    expect(shot.isError, shot.text).toBe(false);
    const stopped = await tools.call('browser_record', { action: 'stop', caption: 'Typing a name and pressing Greet (dev build, e2e)' });
    expect(stopped.text).toContain('Saved the recording to');
    const video = /Saved the recording to (.+\.webm)/.exec(stopped.text)![1]!;
    expect(fs.statSync(video).size).toBeGreaterThan(1000);
    // Evidence lives in the session's artifacts folder, in app data (here the demo's throwaway profile).
    const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
    expect(video.startsWith(userData)).toBe(true);
    expect(video).toContain(path.join('artifacts', SESSION, 'browser', 'greeting.webm'));

    // A site the task does not name: the owner is asked, and nothing opens without a yes.
    const outside = await tools.call('browser_open', { url: 'https://outside.invalid/' });
    expect(outside.isError).toBe(true);
    expect(outside.text).toContain('The owner did not allow opening outside.invalid');

    // Stop: the browser closes and the agent's calls are refused until the owner allows them again.
    await view.getByTestId('agent-browser-stop').click();
    await expect(view).toHaveAttribute('data-phase', 'stopped');
    const refused = await tools.call('browser_read');
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('The owner stopped this session\'s browser.');
    await page.screenshot({ path: `${SHOTS}/browser-stopped.png` });
    // The button that replaces Stop ignores a press for a moment, so a double click on Stop cannot undo it.
    await page.waitForTimeout(900);
    await view.getByTestId('agent-browser-allow').click();
    await expect(page.getByTestId('agent-browser')).toHaveCount(0);
    expect((await tools.open(site.url('/second'))).text).toContain('Title (from the page): "Second"');
    await expect(page.getByTestId('agent-browser')).toBeVisible();
    expect((await tools.call('browser_close')).isError).toBe(false);
    await expect(page.getByTestId('agent-browser')).toHaveCount(0);

    // The Walkthrough: the demo session's own two pictures, and the screenshot and recording the
    // tools saved, with no file copied by the agent.
    const chat = page.getByRole('log', { name: 'Conversation' });
    // With clean answers the evidence sits in the turn's Process, under its one toggle.
    const process = chat.locator('.t-process-toggle, .t-live-toggle').last();
    if (await process.getAttribute('aria-expanded') !== 'true') await process.click();
    await expect(chat.getByTestId('artifact-gallery').locator('li')).toHaveCount(4, { timeout: 15_000 });
    // Declaring the walkthrough adds the check and the captions to the session's own, replacing nothing.
    const wrote = await tools.call('browser_walkthrough', { checks: [{ label: 'Greeting in the browser', status: 'pass', detail: 'Hi Ada (dev build, e2e)' }] });
    expect(wrote.text).toContain('Wrote the walkthrough "Purchases work in production" (5 checks, 4 screenshots and recordings)');
    const walk = chat;
    await expect(walk.getByTestId('artifact-gallery').locator('li')).toHaveCount(4);
    await expect(walk.getByTestId('artifact-checks').locator('li')).toHaveCount(5);
    await expect(walk).toContainText('Greeting in the browser');
    await walk.getByTestId('artifact-gallery').locator('li', { has: page.locator('.af-play') }).locator('button').click();
    const player = walk.locator('video');
    await expect(player).toHaveCount(1);
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth), { timeout: 15_000 }).toBeGreaterThan(600);
    await expect(walk).toContainText('Typing a name and pressing Greet');
    await page.screenshot({ path: `${SHOTS}/browser-walkthrough-recording.png` });

    expect(errors).toEqual([]);
  } finally {
    tools?.close();
    await closeApp(app);
    await site.close();
  }
});

test('browser agent: app_verify launches the dev build as a separate instance, screenshots it and ends it', async () => {
  test.setTimeout(240_000);
  fs.mkdirSync(SHOTS, { recursive: true });
  const before = installedPids();
  const app = await launch();
  let tools: Tools | null = null;
  try {
    const page = await app.firstWindow();
    await expect(page.locator('article.card').first()).toBeVisible();
    tools = await Tools.connect(app);
    const own = await app.evaluate(({ app: a }) => ({ pid: process.pid, userData: a.getPath('userData'), version: a.getVersion() }));

    // One call: start, report the version, open a card, screenshot, write the walkthrough, end.
    const verified = await tools.call('app_verify', { build: 'dev', open: 'demo-hostly' });
    expect(verified.isError, verified.text).toBe(false);
    const version = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version;
    expect(verified.text).toContain(`Agent canvas ${version} (dev build) is running as a separate demo instance`);
    expect(verified.text).toContain('The owner\'s running app was not touched.');
    expect(verified.text).toContain('The instance was ended and its throwaway profile removed.');
    const shot = /Screenshot: (.+\.png)/.exec(verified.text)![1]!;
    expect(shot.startsWith(path.join(own.userData))).toBe(true);
    expect(fs.readFileSync(shot).subarray(1, 4).toString()).toBe('PNG');
    expect(fs.statSync(shot).size).toBeGreaterThan(20_000);
    fs.copyFileSync(shot, `${SHOTS}/browser-app-verify-dev.png`);
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(shot)), 'walkthrough.json'), 'utf8')) as { version?: string; checks: { label: string; status: string; detail?: string }[] };
    const check = manifest.checks.find((c) => c.label === 'Agent canvas dev build starts as a separate instance')!;
    expect(check.status).toBe('pass');
    expect(manifest.version).toBe(version);
    expect(check.detail).toContain('a dev build, not the installed app');
    const pid = Number(/pid (\d+)/.exec(verified.text)![1]);
    expect(pid).not.toBe(own.pid);
    expect(() => process.kill(pid, 0)).toThrow();          // the instance it launched is gone

    // Launch, drive and close by hand: the same tools, on target "app".
    const launched = await tools.call('app_launch', { build: 'dev', fixture: 'large' });
    expect(launched.isError, launched.text).toBe(false);
    const inner = Number(/pid (\d+)/.exec(launched.text)![1]);
    expect(() => process.kill(inner, 0)).not.toThrow();
    const view = page.getByTestId('agent-browser');
    await openChat(page);
    await page.locator('.cs-preview-toggle').click();
    await expect(view).toBeVisible({ timeout: 20_000 });
    await expect(view).toHaveAttribute('data-target', 'app');
    const read = await tools.call('browser_read', { mode: 'text', selector: 'article.card' });
    expect(read.text).toContain('<page-content source="Agent canvas');
    expect((await tools.call('browser_screenshot', { name: 'large-canvas', caption: 'The large demo fixture (dev build, separate instance)' })).isError).toBe(false);
    // The window at its smallest, as the owner might have it; smaller than that it does not go.
    expect((await tools.call('browser_resize', { width: 1100, height: 700 })).text).toContain('The window is now 1100 × 700.');
    const small = await tools.call('browser_screenshot', { name: 'large-canvas-1100', caption: 'The same at 1100 × 700 (dev build, separate instance)' });
    const smallShot = /Saved the screenshot to (.+\.png)/.exec(small.text)![1]!;
    expect(fs.readFileSync(smallShot).readUInt32BE(16)).toBeGreaterThanOrEqual(1100);
    expect((await tools.call('browser_resize', { width: 800, height: 500 })).text).toContain('It did not take 800 × 500');
    await page.screenshot({ path: `${SHOTS}/browser-live-view-app.png` });
    const closed = await tools.call('app_close');
    expect(closed.text).toContain(`Ended the Agent canvas instance this session started (pid ${inner})`);
    expect(() => process.kill(inner, 0)).toThrow();

    // The app under test is still here, and the owner's installed app was never touched.
    expect(await app.evaluate(() => process.pid)).toBe(own.pid);
    expect(installedPids()).toBe(before);
  } finally {
    tools?.close();
    await closeApp(app);
  }
});
