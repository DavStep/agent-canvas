// Exercise native CSS transitions on the real dock, including the frame where direction changes.
import { build } from 'esbuild';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { RADIUS } from '../../../shared/planet.ts';
import { ROLL } from '../../../shared/sphere3d.ts';
import type { CanvasBridge } from '../../../shared/bridge.ts';

async function withDock(check: (page: Page) => Promise<void>, backendFixture = false) {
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
    await page.evaluate(useBackends => {
      const prefs: Awaited<ReturnType<CanvasBridge['getSettings']>> = {
        agentConnection: 'claude-login', agentKeys: { claude: true, codex: true }, openAtLogin: false,
        defaults: { claude: { model: null, effort: null }, codex: { model: null, effort: null } },
        shownModels: { claude: null, codex: null }, acpAgents: [], acpPresets: [],
      };
      const bridge: Partial<CanvasBridge> = {
        onSnapshot(cb) {
          const requests = Array.from({ length: 9 }, (_, i) => ({
            id: String(i), thread: 'original', label: i ? 'Request ' + (i + 1) : 'First request', at: i, status: 'waiting' as const,
          }));
          const publish = (done: boolean) => cb({ generatedAt: 1, demo: true, sessions: [], layout: { version: 1, zones: [], assignments: {} }, banners: { claude: null, codex: null },
            ...(useBackends && { globeChats: {
              'claude-login': { id: 'claude-old', state: 'working' }, 'codex-api': { id: 'codex:existing', state: 'working' },
              'claude-api': { id: 'claude-idle', state: 'idle' },
            } as const }),
            agentRequests: requests.map((r, i) => done && !i ? { ...r, status: 'done' } : r) });
          publish(false);
          const complete = () => publish(true);
          window.addEventListener('finish-request', complete);
          return () => window.removeEventListener('finish-request', complete);
        },
        agentInfo: async () => ({ connection: 'claude-login', available: true, reason: null }),
        // Main lists the logins: here the connected ones Settings has not hidden.
        orchestratorBackends: async () => (['claude-login', 'claude-api', 'codex-api'] as const).filter(c => !prefs.hiddenBackends?.includes(c))
          .map(c => ({ key: c, connection: c, provider: c.startsWith('codex') ? 'codex' as const : 'claude' as const,
            name: ({ 'claude-login': 'Claude subscription', 'claude-api': 'Claude API', 'codex-api': 'Codex API' })[c] })),
        permissions: async () => ({ notifications: 'on' }),
        accounts: async () => { throw new Error('Fixture offline'); },
        openChat: async id => ({ sessionId: id, provider: 'claude', owner: 'here', title: 'Request history', cwd: '/project',
          items: [{ kind: 'user', id: 'msg', text: 'First request', at: 1, images: [] }], hasOlder: false, turn: 'idle',
          model: 'm', models: [], mode: 'default', modes: [], banner: null }),
        closeChat() {}, onChat: () => () => {}, canOpenInEditor: async () => false,
        onPreviewZoom: () => () => {},
        onAccountsChanged: () => () => {}, onOpenSession: () => () => {},
      };
      if (useBackends) {
        bridge.getSettings = async () => ({ ...prefs });
        bridge.setSettings = async patch => { Object.assign(prefs, patch); };
        bridge.accounts = async () => ({
          claude: { provider:'claude', signedIn:true, plan:'Pro', windows:[], email:null, note:null },
          codex: { provider:'codex', signedIn:true, plan:'API key', windows:[], email:null, note:null },
        });
      }
      window.canvas = bridge as CanvasBridge;
    }, backendFixture);
    // In main.tsx's order: the dock's margin (boardShell.css) comes after chat.css.
    for (const file of ['theme.css', 'app.css', 'components/dropdown.css', 'chat/chat.css', 'agent/agent.css', 'agent/requestGlobes.css', 'micro/micro.css', 'components/boardShell.css', 'sidePanel.css', 'motion.css']) {
      await page.addStyleTag({ path: path.join(src, file) });
    }
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
    await check(page);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}

it.skipIf(!testBrowserReady())('slides the dock, reverses from its current position, and only fades under Reduce Motion', () =>
  withDock(async page => {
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
    // Finish a burst on close while both the panel and the face are still entering.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await orb.evaluate(async button => {
      const face = button.querySelector('.agent-idle-globe')!;
      for (let i = 0; i < 4; i++) {
        (button as HTMLButtonElement).click();
        await new Promise(requestAnimationFrame);
        for (const animation of face.getAnimations()) animation.currentTime = Number(animation.effect!.getTiming().duration) * .35;
      }
    });
    await page.locator('.chat-screen').waitFor({ state: 'detached' });
    expect(await orb.getAttribute('aria-expanded')).toBe('false');
    await expect.poll(() => orb.locator('.agent-idle-globe').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const moon = page.getByRole('button', { name: 'First request, Needs you' });
    await moon.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => moon.locator('.request-planet').evaluate(el => getComputedStyle(el).opacity)).toBe('0.24');
    expect(await moon.locator('.request-mark').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    expect(await orb.locator('.agent-idle-globe').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    await moon.click();
    await page.locator('.chat-screen').waitFor({ state: 'detached' });
    expect(await moon.evaluate(el => el === document.activeElement)).toBe(true);
  }), 20_000);

it.skipIf(!testBrowserReady())('orbits across the ring plane, parks with Reduce Motion and holds for the pointer and keyboard', () =>
  withDock(async page => {
    const orb = page.getByTestId('agent-orb');
    const moon = page.getByRole('button', { name: 'First request, Needs you' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await moon.waitFor();
    const controls = page.locator('.request-orbit button[data-slot]');
    const positions = () => controls.evaluateAll(els => els.map(el => getComputedStyle(el).transform));
    const parked = await positions();
    expect(new Set(parked).size).toBe(4);
    await orb.focus();
    await page.mouse.move(500, 250);
    await page.waitForTimeout(230);
    expect(await positions()).toEqual(parked);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => moon.evaluate(el => getComputedStyle(el).transform)).not.toBe(parked[0]);
    await expect.poll(() => moon.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBe(1);
    const moving = await positions();
    await expect.poll(positions).not.toEqual(moving);
    const depth = await controls.evaluateAll(els => els.map(el => ({
      near: el.getAttribute('data-depth') === 'near', z: Number(getComputedStyle(el).zIndex),
    })));
    const planetZ = await orb.locator('.agent-orb').evaluate(el => Number(getComputedStyle(el).zIndex));
    expect(depth.some(d => d.near)).toBe(true);
    expect(depth.some(d => !d.near)).toBe(true);
    expect(depth.every(d => d.near ? d.z > planetZ : d.z < planetZ)).toBe(true);

    // Ask the browser for the actual paint order. Temporarily include the artwork
    // in hit-testing so a new stacking context on a parent is caught as well.
    const artwork = await page.addStyleTag({ content: '.agent-btn canvas { pointer-events:auto !important }' });
    try {
      expect(await controls.evaluateAll(els => els.every(el => {
        const b = el.getBoundingClientRect();
        const stack = document.elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        const ring = stack.indexOf(document.querySelector('.agent-btn .agent-rings')!);
        const moon = stack.indexOf(el);
        return ring >= 0 && moon >= 0 && (moon < ring) === (el.getAttribute('data-depth') === 'near');
      }))).toBe(true);
    } finally {
      await artwork.evaluate(el => el.parentNode?.removeChild(el));
    }
    // Approach the outside of the face, inside its larger hit area.
    const box = (await moon.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 3);
    await expect.poll(() => moon.evaluate(el => el.matches(':hover'))).toBe(true);
    await page.waitForTimeout(160);
    const held = await positions();
    await page.waitForTimeout(200);
    expect(await positions()).toEqual(held);
    // Tab follows stable berths around the corner button even as their screen order changes.
    await page.keyboard.press('Tab');
    await page.mouse.move(500, 250);
    for (const label of ['First request, Needs you', 'Request 2, Needs you', 'Request 3, Needs you', '6 more active requests']) {
      expect(await page.locator(':focus').getAttribute('aria-label')).toBe(label);
      if (!label.startsWith('6 more')) await page.keyboard.press('Tab');
    }
    await page.waitForTimeout(200);
    expect(await positions()).toEqual(held);
    await page.keyboard.press('Enter');
    expect(await page.locator('#request-overflow:popover-open button').count()).toBe(9);
    await page.getByRole('menuitem', { name: 'Request 9 Needs you' }).click();
    const overflow = controls.last();
    await expect.poll(() => overflow.locator('.request-planet').evaluate(el => getComputedStyle(el).opacity)).toBe('0.24');
    expect(await overflow.locator('.request-count').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    expect(await orb.locator('.agent-idle-globe').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    await page.evaluate(() => window.dispatchEvent(new Event('finish-request')));
    const returning = controls.first();
    await expect.poll(() => returning.evaluate(el => el.getAttribute('data-status'))).toBe('done');
    expect(await returning.evaluate(el => (el as HTMLElement).inert)).toBe(true);
    await expect.poll(() => returning.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeLessThan(.85);
    await page.getByRole('button', { name: 'Request 4, Needs you' }).waitFor();
    expect(await controls.last().getAttribute('aria-label')).toBe('5 more active requests');
  }), 20_000);

it.skipIf(!testBrowserReady())('paints an opaque shaded corner face with only the near ring crossing it at every board zoom', () =>
  withDock(async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const orb = page.getByTestId('agent-orb');
    await orb.waitFor();
    expect(await orb.getAttribute('aria-expanded')).toBe('false');
    const face = orb.locator('canvas.agent-idle-globe');
    const pixels = await face.evaluate((element, { radius, roll }) => {
      const face = element as HTMLCanvasElement;
      const rings = face.parentElement!.querySelector<HTMLCanvasElement>('.agent-rings')!;
      const data = (c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const body = data(face), ring = data(rings);
      // Exclude only the antialiased limb. Test gaps between the LEDs too.
      const rim = face.parentElement!.clientWidth * face.width / face.clientWidth * radius / 2 - 1;
      let translucent = 0, near = 0, far = 0, upperLeft = 0, lowerRight = 0;
      for (let y = 0; y < face.height; y++) for (let x = 0; x < face.width; x++) {
        const dx = x + .5 - face.width / 2, dy = y + .5 - face.height / 2;
        if (Math.hypot(dx, dy) > rim) continue;
        const i = 4 * (y * face.width + x);
        if (body[i + 3] !== 255) translucent++;
        if (dx < 0 && dy < 0) upperLeft += body[i]!;
        if (dx > 0 && dy > 0) lowerRight += body[i]!;
        if (ring[i + 3]) {
          if (dx * Math.sin(roll) + dy * Math.cos(roll) > 0) near++;
          else far++;
        }
      }
      return { translucent, upperLeft, lowerRight, near, far, opacity: getComputedStyle(face).opacity };
    }, { radius: RADIUS, roll: ROLL });
    expect(pixels.opacity).toBe('1');
    expect(pixels.translucent).toBe(0);
    expect(pixels.upperLeft).toBeGreaterThan(pixels.lowerRight);
    expect(pixels.near).toBeGreaterThan(0);
    expect(pixels.far).toBe(0);
    const raster = () => face.evaluate(el => (el as HTMLCanvasElement).toDataURL());
    const start = await raster();
    const zoom = page.getByRole('button', { name: /Zoom .*reset to 100%/ });
    for (let i = 0; i < 8; i++) await page.locator('.board').dispatchEvent('wheel', { ctrlKey: true, deltaY: 100, bubbles: true });
    await expect.poll(() => zoom.textContent()).toBe('30%');
    expect(await raster()).toBe(start);
    await zoom.click();
    await expect.poll(() => zoom.textContent()).toBe('100%');
    expect(await raster()).toBe(start);
  }), 20_000);

it.skipIf(!testBrowserReady())('swaps a working backend into its existing chat, filters setup and visibility, and respects Reduce Motion', () =>
  withDock(async page => {
    const orb = page.getByTestId('agent-orb');
    const moons = page.locator('.request-orbit button');
    const picker = page.getByRole('button', { name: /Choose canvas backend/ });
    await expect.poll(() => orb.getAttribute('data-provider')).toBe('claude');
    expect(await moons.count()).toBe(1);
    expect(await orb.evaluate(el => getComputedStyle(el).getPropertyValue('--backend-accent').trim())).toBe('#f29b75');
    expect(await moons.first().locator('.request-caption .mx-codex').count()).toBe(1);
    await moons.first().focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => picker.textContent()).toContain('Codex API');
    expect(await orb.getAttribute('data-provider')).toBe('codex');
    expect(await moons.first().getAttribute('aria-label')).toBe('Claude subscription, Working');
    expect(await page.evaluate(async () => (await window.canvas!.getSettings()).agentConnection)).toBe('codex-api');
    await picker.click();
    const choices = page.locator('.backend-choice');
    expect(await choices.count()).toBe(3);
    expect(await picker.locator('.backend-dot').getAttribute('data-provider')).toBe('codex');
    for (const choice of await choices.all()) {
      const portrait = choice.locator('.backend-dot');
      expect(await portrait.getAttribute('data-provider')).toBe(await choice.getAttribute('data-provider'));
      expect(await portrait.locator('img').getAttribute('alt')).toBe('');
    }
    expect(await orb.evaluate(el => getComputedStyle(el).getPropertyValue('--backend-accent').trim())).toBe('#c7a2ff');
    expect(await choices.locator('[aria-label=Selected]').count()).toBe(1);
    expect(await choices.filter({ hasText: 'Codex subscription' }).count()).toBe(0);
    await page.getByRole('menuitem', { name: 'Manage backends…' }).click();
    const toggle = page.getByRole('switch', { name: 'Codex API Show in globe' });
    await toggle.click();
    await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('false');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close', exact: true }).click();
    await picker.click();
    expect(await choices.count()).toBe(2);
    await page.keyboard.press('Escape');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await moons.first().focus();
    await page.keyboard.press('Enter');
    expect(await page.locator('.backend-transfer').count()).toBe(0);
    await expect.poll(() => picker.textContent()).toContain('Claude subscription');
    expect(await picker.locator('.backend-dot').getAttribute('data-provider')).toBe('claude');
  }, true), 20_000);

it.skipIf(!testBrowserReady())('keeps the globe neutral except for up to three individual backend LEDs', () =>
  withDock(async page => {
    const orb = page.getByTestId('agent-orb');
    for (const provider of ['claude', 'codex']) {
      if (provider === 'codex') {
        await page.getByRole('button', { name: 'Codex API, Working' }).press('Enter');
      }
      await expect.poll(() => orb.getAttribute('data-provider')).toBe(provider);
      const face = orb.locator('.agent-idle-globe');
      const sample = () => face.evaluate((el, name) => {
        const canvas = el as HTMLCanvasElement;
        const ctx = canvas.getContext('2d')!;
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const tinted: number[] = [];
        // At this viewport's 1x raster an LED is a single device pixel.
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
          if (pixels[i + 3] === 255 && (name === 'codex' ? b - g > 8 : r - b > 8)) tinted.push(i / 4);
        }
        return tinted;
      }, provider);
      const seen = new Set<number>(), restored = new Set<number>();
      for (let frame = 0; frame < 34; frame++) {
        const tinted = await sample();
        expect(tinted.length).toBeLessThanOrEqual(3);
        for (const id of seen) if (!tinted.includes(id)) restored.add(id);
        for (const id of tinted) seen.add(id);
        await page.waitForTimeout(120);
      }
      expect(seen.size).toBeGreaterThan(3);
      expect(restored.size).toBeGreaterThan(0);
      expect(await orb.locator('.agent-rings').evaluate(el => getComputedStyle(el).color))
        .toBe(await page.locator('.board-globe').first().evaluate(el => getComputedStyle(el).color));
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect.poll(sample).toEqual([]);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  }, true), 30_000);

it.skipIf(!testBrowserReady())('sizes the composer from its text, caps long drafts and shrinks after clearing', () =>
  withDock(async page => {
    await page.getByTestId('agent-orb').click();
    const field = page.locator('.cp-field');
    const height = () => field.evaluate(el => el.clientHeight);
    const short = await height();
    await field.fill('One line');
    expect(await height()).toBe(short);
    await field.fill('A wrapped line\n'.repeat(80));
    const tall = await height();
    expect(tall).toBeGreaterThan(short);
    expect(tall).toBeLessThanOrEqual(await page.evaluate(() => Math.ceil(innerHeight / 3)));
    expect(await field.evaluate(el => el.scrollHeight)).toBeGreaterThan(tall);
    expect(await field.evaluate(el => el.style.height)).toBe('');
    await field.fill('');
    expect(await height()).toBe(short);
  }), 20_000);
