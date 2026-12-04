// Run the card and the grouped Sessions list through fresh snapshots in a plain renderer.
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import type { SessionView } from '../../../shared/types.ts';
import { session } from '../testSession.ts';

it.skipIf(!testBrowserReady())('settles both surfaces on state changes, preserves the working loop on refresh and honors Reduce Motion', async () => {
  const src = path.resolve(import.meta.dirname, '..');
  const bundle = await build({
    stdin: { resolveDir: src, loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import './theme.css'; import './app.css'; import './chat/chat.css'; import './micro/micro.css';
      import {Card} from './components/Card.tsx';
      import {Rail} from './chat/Rail.tsx';
      import './motion.css';
      const root = createRoot(document.body);
      window.addEventListener('snapshot', ({detail: s}) => flushSync(() => root.render(<>
        <Card session={s} now={0} onSelect={()=>{}} selected={false}/>
        <Rail sessions={[s]} currentId="" layout={{version:1,zones:[],assignments:{}}} now={0} onOpen={()=>{}} onNewSession={()=>{}}/>
      </>))); ` },
    bundle: true, write: false, outdir: 'out', jsx: 'automatic', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl' },
  });
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 650 }, reducedMotion: 'no-preference' });
    page.setDefaultTimeout(2500);
    await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
    await page.addScriptTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
    const publish = (patch: Partial<SessionView>) => page.evaluate(s => {
      window.dispatchEvent(new CustomEvent('snapshot', { detail: s }));
    }, session({ id: 'worker', name: 'Worker', provider: 'codex', ...patch }));
    const plate = page.locator('.card-summary > .mx');
    const row = page.locator('button.rail-row');
    const working = { state: 'working' } as const;
    const done = { state: 'needs_you', need: 'reply' } as const;
    const idle = { state: 'idle' } as const;
    await publish(working);
    const ring = await plate.locator('.mx-ring rect').evaluateHandle(el => el.getAnimations()[0]!);
    await publish({ ...working, activity: 'Reading progress' });
    const step = page.locator('.run-step.is-current');
    const original = await step.elementHandle();
    const entrance = () => step.evaluate(el => {
      const css = getComputedStyle(el);
      return [css.animationName, css.animationDuration, css.animationTimingFunction];
    });
    const first = await entrance();
    await publish({ ...working, activity: 'Reading the next update' });
    expect(await step.evaluate((el, prior) => el === prior, original)).toBe(true);
    const next = await entrance();
    expect(next[0]).not.toBe(first[0]);
    expect(next.slice(1)).toEqual(first.slice(1));
    await publish({ ...working, activity: 'Reading the next update' });
    expect(await entrance()).toEqual(next);

    expect(await plate.locator('.mx-ring rect').evaluate((el, before) => el.getAnimations()[0] === before, ring)).toBe(true);
    await publish(done);
    await plate.evaluate(async el => {
      await Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished));
    });
    await publish(idle);
    const middle = await plate.evaluate(el => {
      // Seek the actual native transitions before a second snapshot interrupts them.
      for (const a of el.getAnimations({ subtree: true })) { a.pause(); a.currentTime = 140; }
      return [...el.querySelectorAll('circle')].map(dot => Number(getComputedStyle(dot).opacity));
    });
    expect(middle[4]).toBe(1);
    expect(middle.some(o => o > 0.12 && o < 1)).toBe(true);
    expect(await row.evaluate(el => el.closest('section')!.ariaLabel)).toBe('Idle');
    expect(await row.locator('.body').evaluate(el => getComputedStyle(el).animationName)).toBe('status-settle');
    await publish({ state: 'needs_you', need: 'permission' });
    await publish({ state: 'needs_you', need: 'interrupted', interruption: { kind: 'killed', reason: 'Process ended', at: 0, resetsAt: null } });
    expect(await row.evaluate(el => el.closest('section')!.ariaLabel)).toBe('Interrupted');
    expect(await plate.getAttribute('data-state')).toBe('interrupted');
    expect(await plate.locator('.on').count()).toBe(5);
    // A retargeted plate has visible ink on the first frame, even if the prior sweep had not settled.
    const brightest = await plate.locator('.on').evaluateAll(dots => Math.max(...dots.map(dot => Number(getComputedStyle(dot).opacity))));
    expect(brightest).toBeGreaterThan(.3);
    await publish(working);
    expect(await plate.locator('.mx-ring rect').evaluate(el => el.getAnimations().length)).toBe(1);

    const outcome = { kind: 'unverified', declared: true, where: { at: 'branch', branch: 'dav/test' } } as const;
    await publish({ ...done, name: 'Adjust shelf spacing and brackets', branch: 'dav/test', outcome });
    expect(await page.locator('.card-summary .request-state').textContent()).toBe('Unchecked');
    expect(await page.locator('.card-outcome').textContent()).toContain('dav/test');
    const warning = await page.locator('.request-state').evaluate(label => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--orb-warning)';
      label.append(probe);
      const ink = getComputedStyle(probe).color;
      probe.remove();
      return ink;
    });
    expect(await page.locator('.request-state').evaluate(el => getComputedStyle(el).color)).toBe(warning);
    // Sample the initial, intermediate and settled fills while the label already says Unchecked.
    const frames = await plate.evaluate(el => {
      const animations = el.getAnimations({ subtree: true });
      return [0, 90, 400].map(time => {
        for (const animation of animations) { animation.pause(); animation.currentTime = time; }
        return [...el.querySelectorAll('circle.on')].map(dot => getComputedStyle(dot).fill);
      });
    });
    for (const fills of frames) expect(fills).toEqual(Array(9).fill(warning));
    expect(await row.evaluate(el => el.closest('section')!.ariaLabel)).toBe('Unchecked');
    const headerDots = page.locator('.rail-group[aria-label="Unchecked"] h2 circle.on');
    expect(await headerDots.evaluateAll(dots => dots.map(dot => getComputedStyle(dot).fill))).toEqual(Array(9).fill(warning));
    expect(await row.locator('.d span').first().evaluate(el => getComputedStyle(el).color)).toBe(warning);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const chatKind of ['task', 'infra'] as const) {
      const matrix = chatKind === 'task' ? plate : page.locator('.infra-state > .mx');
      await publish({ ...done, chatKind, outcome });
      expect(await matrix.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
      expect(await matrix.locator('circle.on').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).fill))).toEqual(Array(9).fill(warning));
      await publish({ ...idle, chatKind, outcome });
      expect(await matrix.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
      expect(await matrix.locator('circle').evaluateAll(dots => dots.map(dot => Number(getComputedStyle(dot).opacity)))).toEqual(
        [.12, .12, .12, .12, 1, .12, .12, .12, .12]);
      expect(await row.locator('.body').evaluate(el => el.getAnimations().length)).toBe(0);
    }
    await publish({ ...done, outcome: { kind: 'verified', declared: true } });
    const doneInk = await page.locator('.request-state.is-done').evaluate(el => getComputedStyle(el).color);
    expect(doneInk).not.toBe(warning);
    expect(await plate.locator('circle.on').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).fill))).toEqual(Array(9).fill(doneInk));
  } finally { await browser.close(); }
}, 15_000);
