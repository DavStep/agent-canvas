// Render the real board in an isolated document with a fixed camera and local slot storage.
import { build } from 'esbuild';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const fixture = (marked: boolean) => `
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { Canvas } from './components/Canvas.tsx';
import { zoneActivity } from './canvas/zoneActivity.ts';
import { ZoneActionsHost, ZoneFocus } from './canvas/zoneFocus.ts';
import { cleanZoneSlots } from '../../shared/cardSlots.ts';
import { session } from './testSession.ts';

const cards = ['Prize wheel and Spin button', 'VIP quests', 'Daily rewards', 'Season progress', 'Older chat']
  .map((name, i) => session({ id: ['wheel', 'vip', 'daily', 'season', 'older'][i], name, model: 'Test', lastPromptAt: 5000 - i }));
const group = { zone: { id:'z', name:'Project', kind:'folder', path:'/work/a', x:0, y:0, size:{width:1250, minHeight:280} }, cards };
const groups = [group];
const reminders = ${marked} ? ['vip'] : [];
const conversations = { messages:{}, pins:reminders, attentionMarks:reminders, manualZones:[] };
localStorage.setItem('agent-canvas.conversation-order', JSON.stringify(conversations));
const layout = { zones:[group.zone], assignments:Object.fromEntries(cards.map(s => [s.id, group.zone.id])) };
const activity = zoneActivity(cards, layout);
const transform = { x:315, y:24, k:1.134 };
const noop = () => {};
const view = { transform, watch(fn) { fn(transform); return noop; }, fit:noop, glideTo:noop, hold:noop, panAtEdge:noop, centerOn:noop };
const initial = { columns:[['wheel','vip'],['daily'],['season']], earlier:['older'], frames:{
  vip:{ left:255, top:-3, outside:true, width:232, height:440 },
  '@project:z':{left:0,top:0,width:232,height:98},
  wheel:{ left:256, top:42, width:346, height:282, sizeOnly:true }
} };
const tiles = [{id:'run', outside:true, left:-266, top:0, col:0, width:240, height:368,
  node:<div style={{width:240,height:368,background:'var(--panel)',padding:16,borderRadius:12}}>Project · Running</div>}];
function Board() {
  const [selected, select] = useState('vip');
  const [focused, focus] = useState(true);
  const [slots, setSlots] = useState(() => cleanZoneSlots(JSON.parse(localStorage.slots ?? JSON.stringify(initial))));
  const save = (_, id, frame) => {
    const next = cleanZoneSlots({...slots, frames:{...slots.frames, [id]:frame}});
    localStorage.slots = JSON.stringify(next);
    setSlots(next);
  };
  return <ZoneFocus.Provider value={{ current:focused ? group : null, choose:focus, activity }}>
    <ZoneActionsHost.Provider value={document.getElementById('tools')}>
      <Canvas groups={groups} layout={layout} sessions={cards} selectedId={selected} onSelect={select}
        now={6000} view={view} request={null} conversations={conversations} cardSlots={() => slots}
        onFrameCard={save} onTidyZone={noop} zoneItems={() => tiles}/>
      <button id="scope" onClick={() => focus(!focused)}>Switch view</button>
    </ZoneActionsHost.Provider>
  </ZoneFocus.Provider>;
}
createRoot(document.querySelector('.workspace')).render(<Board/>);
`;

async function settle(page: Page) {
  await page.evaluate(async () => {
    const paint = () => new Promise(requestAnimationFrame);
    await paint();
    await paint();
    await Promise.allSettled(document.getAnimations().filter(a => a.effect!.getComputedTiming().endTime !== Infinity).map(a => a.finished));
    await paint();
  });
}

it.skipIf(!testBrowserReady()).each([false, true])('keeps focused chats clear after loading stretched cards, Tidy, overview and drag (marked and pinned: %s)', async marked => {
  const src = path.resolve(import.meta.dirname, '..');
  const bundle = await build({
    stdin: { contents: fixture(marked), loader: 'tsx', resolveDir: src },
    bundle: true, write: false, format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'empty' },
  });
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1770, height: 880 } });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://canvas.test/', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><div id="tools" style="display:flex"></div><div class="workspace" style="height:820px"></div>' }));
    async function open() {
      await page.goto('http://canvas.test/');
      for (const file of ['theme.css', 'app.css', 'micro/micro.css', 'board/board.css', 'motion.css']) {
        await page.addStyleTag({ path: path.join(src, file) });
      }
      await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
      await page.locator('[data-card-id=vip]').waitFor();
    }
    const vip = page.locator('[data-card-id=vip]');
    const wheel = page.locator('[data-card-id=wheel]');
    async function check(step: string) {
      await settle(page);
      const boxes = await page.locator('.zone > .cards .card[data-card-id], .zone-band-title').evaluateAll(els =>
        els.map(el => {
          const { left, top, right, bottom } = el.getBoundingClientRect();
          return { id: el.getAttribute('data-card-id') ?? 'heading', left, top, right, bottom };
        }));
      expect(boxes.filter(b => b.id !== 'heading')).toHaveLength(5);
      if (marked) {
        const mark = (await vip.locator('.attention-mark svg').boundingBox())!;
        const pin = (await vip.locator('.chat-pin').boundingBox())!;
        const plate = (await vip.locator('.card-summary > .mx').boundingBox())!;
        expect(mark.width, step).toBeGreaterThan(0);
        expect(pin.width, step).toBeGreaterThan(0);
        expect(mark.x + mark.width, step).toBeLessThan(pin.x);
        expect(mark.y + mark.height, step).toBeLessThanOrEqual(plate.y + .01);
      }
      for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
          step + ' — ' + a.id + ' overlaps ' + b.id).toBe(true);
      }
      return (await vip.boundingBox())!;
    }
    await open();
    const initial = await check('initial');
    expect(await page.locator('[data-resize-card], .card-resize, .card[data-fixed-size]').count()).toBe(0);
    const project = page.locator('.orchestrator-card');
    for (const card of [project, vip, wheel, page.locator('[data-card-id=daily]')]) {
      expect(await card.evaluate((el: HTMLElement) => [el.offsetWidth, el.style.height, el.scrollHeight <= el.clientHeight])).toEqual([232, '', true]);
    }
    expect(initial.height).toBeLessThan(211 * 1.134);
    const wheelStart = (await wheel.boundingBox())!;
    expect(wheelStart.x - (initial.x + initial.width)).toBeCloseTo(24 * 1.134);
    await wheel.click();
    await page.locator('[data-card-id=wheel].is-selected').waitFor();
    expect(await check('selection')).toEqual(initial);
    // Former grip coordinates belong to the card. A click opens it without writing a frame.
    for (const card of [project, vip]) {
      const r = (await card.boundingBox())!;
      const x = r.x + r.width - 9, y = r.y + r.height - 9;
      expect(await card.evaluate((el, p) => {
        const hit = document.elementFromPoint(p.x, p.y)!;
        return el.contains(hit) && !getComputedStyle(hit).cursor.includes('resize');
      }, { x, y })).toBe(true);
      await page.mouse.click(x, y);
      expect(await card.getAttribute('aria-current')).toBe('true');
    }
    expect(await page.evaluate(() => localStorage.getItem('slots'))).toBeNull();
    await open();
    expect(await check('reopen')).toEqual(initial);
    await page.locator('.zone-tidy').click();
    expect(await check('Tidy')).toEqual(initial);
    const grid = page.locator('.zone > .cards');
    const pickup = await grid.evaluate(el => [el.clientWidth, el.clientHeight]);
    await page.mouse.move(initial.x + initial.width - 9, initial.y + initial.height - 9);
    await page.mouse.down();
    await page.mouse.move(initial.x + 60, initial.y + 200, { steps: 4 });
    await page.locator('.card.is-dragging').waitFor();
    await page.locator('.cards[data-grid-drag]').waitFor();
    // Local size properties reach the drop outline without cascading into card artwork.
    expect(await grid.evaluate(el => {
      const outline = getComputedStyle(el, '::before');
      return [parseFloat(outline.width), parseFloat(outline.height)];
    })).toEqual(pickup);
    expect(await vip.evaluate(el => getComputedStyle(el).getPropertyValue('--held-width'))).toBe('');
    expect(await vip.evaluate(el => getComputedStyle(el).cursor)).toBe('grabbing');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await check('cancel')).toEqual(initial);
    expect(await vip.getAttribute('data-drag-grip')).toBeNull();
    await page.click('#scope');
    await check('overview');
    await page.click('#scope');
    expect(await check('refocus')).toEqual(initial);

    // Return to the grid, then park it again with just its top edge over the rim.
    async function dragTo(from: typeof initial, x: number, y: number) {
      await page.mouse.move(from.x + 42, from.y + 46);
      await page.mouse.down();
      // A priority slot can be just three pixels from the drop. Cross the drag threshold first.
      await page.mouse.move(from.x + 42, from.y + 66);
      await page.locator('.card.is-dragging').waitFor();
      await page.mouse.move(x + 42, y + 46, { steps: 5 });
      await page.mouse.up();
    }
    await dragTo(initial, initial.x, initial.y + 100);
    const inside = await check('back inside');
    expect(await page.evaluate(() => JSON.parse(localStorage.slots).frames?.vip)).toBeUndefined();
    await dragTo(inside, initial.x, initial.y);
    expect(await check('fresh drop')).toEqual(initial);
    expect(await page.evaluate(() => JSON.parse(localStorage.slots).frames.vip)).toEqual({ outside: true, left: 255, top: -3 });
    await open();
    expect(await check('reload after drag')).toEqual(initial);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 20000);
