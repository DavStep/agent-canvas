// Feed real snapshots to the board so this also exercises the zone's ResizeObserver and stacking.
import path from 'node:path';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const fixture = `
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useState } from 'react';
import { Canvas } from './components/Canvas.tsx';
import { session } from './testSession.ts';
import '@fontsource/inter/latin-500.css';
import '@fontsource/geist-mono/latin-400.css';
import './theme.css'; import './app.css'; import './chat/chat.css'; import './board/board.css';
import './artifacts/artifacts.css'; import './safety/safety.css'; import './micro/micro.css'; import './motion.css';

const conversations = { messages:{}, pins:['garden'], manualZones:[] };
localStorage.setItem('agent-canvas.conversation-order', JSON.stringify(conversations));
const zone = { id:'z', name:'Garden', kind:'custom', x:0, y:0, size:{width:284, minHeight:280} };
const layout = { zones:[zone] };
const noop = () => {};
const transform = { x:32, y:32, k:Number(location.search.slice(1)) };
const view = { transform, watch(fn) { fn(transform); return noop; }, fit:noop, glideTo:noop, hold:noop, panAtEdge:noop, centerOn:noop };
const steps = ['npm run check-model', 'npm test -- garden'].map(label => ({kind:'command', label, status:'done', durationMs:300}));
const below = session({ id:'below', name:'Inventory icons' });
const other = session({ id:'other', name:'Workshop lighting', state:'needs_you', need:'permission', activity:'Allow this change to the workshop lighting?' });
const root = createRoot(document.querySelector('.workspace'));
function Board({activity, count}) {
  const width = Number(location.hash.slice(1));
  const [frame, setFrame] = useState({ left:0, top:0, width, height:0, sizeOnly:true });
  const cards = [session({ id:'garden', name:'Improve garden house 3D model', state:'working', rawStatus:'busy',
    provider:'acp', acp:{id:'codex', icon:'codex', name:'Codex'}, model:'GPT-5', safety:'turbo',
    activity, recentSteps:steps.slice(0,count) }), below, other];
  const slots = { columns:[['garden','other','below']], earlier:[], frames:{garden:frame} };
  return <Canvas groups={[{zone,cards}]} layout={layout} sessions={cards} selectedId={null} onSelect={noop}
    now={300000} view={view} request={null} conversations={conversations} cardSlots={() => slots}
    onFrameCard={(_, id, next) => setFrame(next)}/>;
}
window.publish = (activity, count) => flushSync(() => root.render(<Board activity={activity} count={count}/>));
window.publish('Thinking', 2);
window.measure = () => {
  const box = selector => document.querySelector(selector).getBoundingClientRect();
  const card = box('[data-card-id=garden]');
  return { height:card.height, width:card.width, top:card.top, footer:box('[data-card-id=garden] .board-card-footer').top,
    facts:box('[data-card-id=garden] .board-card-facts').top, counters:box('.card-artifacts').top,
    grip:box('[data-resize-card=garden]').top,
    below:box('[data-card-id=below]').top, other:box('[data-card-id=other]').top };
};
`;

declare const window: Window & {
  publish(activity: string | null, count: number): void;
  measure(): Record<string, number>;
};

async function settle(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(document.getAnimations().filter(a => a.effect!.getComputedTiming().endTime !== Infinity).map(a => a.finished));
    await new Promise(requestAnimationFrame);
    return window.measure();
  });
}

it.skipIf(!testBrowserReady())('keeps the working card, footer, resize handle and neighbors still as activity changes', async () => {
  const bundle = await build({
    stdin: { resolveDir: path.resolve(import.meta.dirname, '..'), loader: 'tsx', contents: fixture },
    bundle: true, write: false, outdir: 'out', jsx: 'automatic', format: 'esm',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl' },
  });
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 352, height: 860 }, deviceScaleFactor: 2 });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://canvas.test/**', route => route.fulfill({ contentType: 'text/html', body: `
      <!doctype html><div class="workspace" style="height:860px"></div>
      <script>window.canvasArtifacts={onCounts:fn=>fn({garden:{tasks:null,files:4,media:2,walkthrough:true,open:0}})}</script>` }));
    const long = 'Thinking about how to improve the garden house roof and the windows';
    for (const [width, zoom] of [[232, 1], [160, 0.775]] as const) {
      await page.goto(`http://canvas.test/?${zoom}#${width}`);
      await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
      await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
      const card = page.locator('[data-card-id=garden]');
      await card.locator('.chat-pin').waitFor();
      await card.hover();
      const short = await settle(page);
      expect(short.width).toBeCloseTo(width * zoom);
      expect(await card.locator('.title').evaluate(el => el.clientHeight)).toBe(40);
      expect(await page.locator('[data-card-id=other] .is-current > span').evaluate(el => el.clientHeight)).toBe(32);
      const label = card.locator('.run-step.is-current > span');
      const original = await label.elementHandle();
      await page.evaluate(text => window.publish(text, 2), long);
      expect(await settle(page)).toEqual(short);
      expect(await label.evaluate((el, prior) => ({
        mounted: el === prior, title: el.getAttribute('title'), height: el.clientHeight, overflow: el.scrollWidth > el.clientWidth,
      }), original)).toEqual({ mounted: true, title: long, height: 16, overflow: true });

      await page.evaluate(() => window.publish(null, 0));
      expect(await settle(page)).toEqual(short);
      expect(await card.locator('.run-step').count()).toBe(0);
      const rapid = await page.evaluate(async text => {
        const frames = [];
        const updates = ['Thinking', text, 'Reading\nmodel', 'Working', null, text];
        for (let i = 0; i < 36; i++) {
          window.publish(updates[i % updates.length]!, i % 3);
          await new Promise(requestAnimationFrame);
          frames.push(window.measure());
        }
        return frames;
      }, long);
      for (const frame of rapid) expect(frame).toEqual(short);
      expect(await settle(page)).toEqual(short);
      expect(await card.locator('.run-step').count()).toBe(3);

      // A real resize still changes the saved height. Live updates must respect it.
      const grip = page.locator('[data-resize-card=garden]');
      await grip.press('ArrowDown');
      const resized = await settle(page);
      expect(resized.height).toBeCloseTo(short.height! + 16 * zoom);
      await page.evaluate(() => window.publish('Thinking', 0));
      expect(await settle(page)).toEqual(resized);
      expect(await card.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    }
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 30000);
