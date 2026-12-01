// Exercise native CSS transitions on the real dock, including the frame where direction changes.
import { build } from 'esbuild';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import type { CanvasBridge } from '../../../shared/bridge.ts';

it.skipIf(!testBrowserReady())('slides the dock, reverses from its current position, and only fades under Reduce Motion', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const src = path.resolve(import.meta.dirname, '..');
    const bundle = await build({
      stdin: { contents: "import {createRoot} from 'react-dom/client'; import {App} from './App.tsx'; createRoot(document.body).render(<App/>);", loader: 'tsx', resolveDir: src },
      bundle: true, write: false, format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty' },
    });
    await page.route('http://canvas.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto('http://canvas.test/');
    await page.evaluate(() => {
      const bridge: Partial<CanvasBridge> = {
        onSnapshot(cb) {
          cb({ generatedAt: 1, demo: true, sessions: [], layout: { version: 1, zones: [], assignments: {} }, banners: { claude: null, codex: null },
            agentRequests: [{ id: 'one', thread: 'original', label: 'First request', at: 1, status: 'waiting' }] });
          return () => {};
        },
        agentInfo: async () => ({ connection: 'claude-login', available: true, reason: null }),
        permissions: async () => ({ notifications: 'on' }),
        accounts: async () => { throw new Error('Fixture offline'); },
        openChat: async id => ({ sessionId: id, provider: 'claude', owner: 'here', title: 'Request history', cwd: '/project',
          items: [{ kind: 'user', id: 'msg', text: 'First request', at: 1, images: [] }], hasOlder: false, turn: 'idle',
          model: 'm', models: [], mode: 'default', modes: [], banner: null }),
        closeChat() {}, onChat: () => () => {}, canOpenInEditor: async () => false,
        onPreviewZoom: () => () => {},
        onAccountsChanged: () => () => {}, onOpenSession: () => () => {},
      };
      window.canvas = bridge as CanvasBridge;
    });
    // In main.tsx's order: the dock's margin (boardShell.css) comes after chat.css.
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'agent/agent.css', 'agent/requestGlobes.css', 'components/boardShell.css', 'sidePanel.css', 'motion.css']) {
      await page.addStyleTag({ path: path.join(src, file) });
    }
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
    const orb = page.getByTestId('agent-orb');
    await orb.waitFor();
    for (const reduced of [false, true]) {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      const samples = await orb.evaluate(async el => {
        const button = el as HTMLButtonElement;
        const paint = () => new Promise(requestAnimationFrame);
        button.click();
        await paint();
        const panel = document.querySelector<HTMLElement>('.chat-screen.is-panel')!;
        const style = () => getComputedStyle(panel);
        const props = style().transitionProperty;
        const values = () => ({
          x: panel.getBoundingClientRect().left, width: panel.offsetWidth,
          opacity: Number(style().opacity),
        });
        // Seek to an actual intermediate compositor frame before reversing the control.
        for (const a of panel.getAnimations()) a.currentTime = Number(a.effect!.getTiming().duration) * .35;
        const opening = values();
        button.click();
        await Promise.resolve();
        const closing = values();
        const inert = panel.inert;
        button.click();
        await Promise.resolve();
        const same = panel === document.querySelector('.chat-screen') && !panel.inert;
        await Promise.allSettled(panel.getAnimations().map(a => a.finished));
        return { opening, closing, settled: values(), same, inert, props,
          ring: getComputedStyle(button.querySelector('.agent-rings')!).opacity };
      });
      expect(samples.same && samples.inert).toBe(true);
      expect(samples.opening.width).toBe(samples.settled.width);
      expect(samples.opening.opacity).toBeGreaterThan(0);
      expect(samples.opening.opacity).toBeLessThan(1);
      expect(Math.abs(samples.closing.x - samples.opening.x)).toBeLessThan(2);
      expect(samples.settled.opacity).toBe(1);
      expect(samples.ring).toBe('1');
      await expect.poll(() => orb.locator('.agent-idle-globe').evaluate(el => getComputedStyle(el).opacity)).toBe('0.24');
      if (reduced) {
        expect(samples.props).toBe('opacity');
        expect(samples.opening.x).toBe(samples.settled.x);
      } else {
        expect(samples.props).toBe('transform, opacity');
        expect(samples.opening.x).toBeGreaterThan(samples.settled.x + 5);
      }
      await orb.click();
      await page.locator('.chat-screen').waitFor({ state: 'detached' });
      await expect.poll(() => orb.locator('.agent-idle-globe').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    }
    const moon = page.getByRole('button', { name: 'First request, Needs you' });
    await moon.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => moon.locator('.request-planet').evaluate(el => getComputedStyle(el).opacity)).toBe('0.24');
    expect(await moon.locator('.request-mark').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    expect(await orb.locator('.agent-idle-globe').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    await moon.click();
    await page.locator('.chat-screen').waitFor({ state: 'detached' });
    expect(await moon.evaluate(el => el === document.activeElement)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 20_000);
