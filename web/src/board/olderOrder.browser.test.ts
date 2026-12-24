// The same conversations on either side of the age cutoff, with stale slots and unequal heights.
import { build } from 'esbuild';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const fixture = `
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { Canvas } from './components/Canvas.tsx';
import { zoneActivity } from './canvas/zoneActivity.ts';
import { ZoneActionsHost, ZoneFocus } from './canvas/zoneFocus.ts';
import { arrangeZone, shownSlots, isAged } from './canvas/cardSlots.ts';
import { session } from './testSession.ts';

const hour = 3600000, now = 48 * hour;
const keys = ['b','a','prompt','state','sent','opened','stopped','pin'];
const cards = ['r-', 'o-'].flatMap(prefix => keys.map((key, i) => session({
  id: prefix + key, name: key === 'pin' ? 'Pinned conversation with a longer title' : key,
  model: key === 'pin' ? 'Test' : null, stopped: key === 'stopped',
  stateSince: (prefix === 'r-' ? 44 : 20) * hour + (key === 'state' ? 1000 : 0),
  lastPromptAt: (key === 'prompt' ? 12 : 10) * hour, startedAt: (8 - i) * hour,
})));
const group = { zone: { id:'z', name:'Project', kind:'folder', path:'/work/a', x:0, y:0, size:{width:1050, minHeight:280} }, cards };
const groups = [group];
const prefs = { opened:{'o-opened':16*hour,'r-opened':16*hour}, messages:{'o-sent':14*hour,'r-sent':14*hour},
  pins:['o-pin','r-pin'], attentionMarks:[], manualZones:[] };
const saved = { columns:[keys.map(k=>'r-'+k), ['o-pin','o-stopped']], earlier:keys.slice(0,6).map(k=>'o-'+k) };
const slots = arrangeZone(saved, cards, { now, foldAfterMs:8*hour, startup:true, away:false, heightOf:()=>110 });
const shown = shownSlots(slots, new Set(cards.map(s=>s.id)), new Set(cards.filter(s=>isAged(s, now, 8*hour)).map(s=>s.id)));
const layout = { zones:[group.zone], assignments:Object.fromEntries(cards.map(s => [s.id, group.zone.id])) };
const activity = zoneActivity(cards, layout);
const transform = { x:50, y:12, k:0.85 };
const noop = () => {};
const view = { transform, watch(fn) { fn(transform); return noop; }, fit:noop, glideTo:noop, hold:noop, panAtEdge:noop, centerOn:noop };

function Board() {
  const [focused, focus] = useState(false);
  const [conversations, update] = useState(prefs);
  const [runs, setRuns] = useState([]);
  const [search, setSearch] = useState(null);
  window.findOlder = () => setSearch({ cards: new Set(['o-a']), zones: new Set(), active: 'o-a' });
  window.link = () => setRuns(['r-', 'o-'].map(prefix => ({
    id: prefix + 'run', status: 'started', node: prefix + 'opened', target: { kind: 'new' },
    edges: [{ from: prefix + 'b', state: 'done' }],
  })));
  window.scope = () => focus(f => !f);
  window.change = patch => update(c => ({...c, ...patch}));
  return <ZoneFocus.Provider value={{ current:focused ? group : null, choose:focus, activity }}>
    <ZoneActionsHost.Provider value={document.getElementById('tools')}>
      <Canvas groups={groups} layout={layout} sessions={cards} selectedId={null} onSelect={noop}
        now={now} search={search} runs={runs} view={view} request={null} conversations={conversations} cardSlots={() => shown} />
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

it.skipIf(!testBrowserReady())('reads Older in the same visible order as recent chats on expansion, focus and reload', async () => {
  const src = path.resolve(import.meta.dirname, '..');
  const bundle = await build({
    stdin: { contents: fixture, loader: 'tsx', resolveDir: src },
    bundle: true, write: false, format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'empty' },
  });
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1010, height: 1100 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://canvas.test/', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><div id="tools" style="display:flex"></div><div class="workspace" style="height:1060px"></div>' }));
    async function open() {
      await page.goto('http://canvas.test/');
      for (const file of ['theme.css', 'app.css', 'micro/micro.css', 'board/board.css', 'motion.css']) {
        await page.addStyleTag({ path: path.join(src, file) });
      }
      await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
      await page.locator('[data-card-id=r-pin]').waitFor();
    }

    const toggle = page.locator('.zone-earlier button').first();
    async function order(prefix: string) {
      await settle(page);
      return page.locator(`[data-card-id^="${prefix}-"]`).evaluateAll(cards => cards.map(el => {
        const { left, top } = el.getBoundingClientRect();
        return { id: el.getAttribute('data-card-id')!.slice(2), left, top };
      }).sort((a, b) => a.top - b.top || a.left - b.left).map(b => b.id));
    }
    await open();
    expect(await order('o')).toEqual([]);
    await toggle.click();
    const recent = await order('r');
    expect(recent).toEqual(['pin', 'stopped', 'opened', 'sent', 'prompt', 'state', 'a', 'b']);
    expect(await order('o')).toEqual(recent);
    await page.evaluate('window.scope()');
    await page.locator('.zone.is-bare').waitFor();
    expect(await order('o')).toEqual(recent);
    await toggle.click();
    await settle(page);
    await toggle.click();
    expect(await order('o')).toEqual(recent);
    await open();
    expect(await order('o')).toEqual(recent);
    // A new message alone must not shuffle a visible row. Changing a pin can move that chat.
    await page.evaluate("window.change({ messages: { 'o-b': 123456789 } })");
    expect(await order('o')).toEqual(recent);
    await page.evaluate("window.change({ pins: ['o-b', 'o-pin'] })");
    expect(await order('o')).toEqual(['b', ...recent.slice(0, -1)]);
    await page.evaluate("window.change({ manualZones: ['z'] })");
    expect(await order('o')).toEqual(['b', 'a', 'prompt', 'state', 'sent', 'opened', 'pin', 'stopped']);
    // A source with the lowest rank precedes its higher-ranked consumer, within each group.
    await open();
    await page.evaluate('window.link()');
    expect(await order('r')).toEqual(['pin', 'stopped', 'b', 'opened', 'sent', 'prompt', 'state', 'a']);
    expect(await order('o')).toEqual(await order('r'));
    // Search reveals the same order without persisting a change to the fold preference.
    await toggle.click();
    await settle(page);
    await page.evaluate('window.findOlder()');
    expect(await order('o')).toEqual(await order('r'));
    await open();
    expect(await order('o')).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 20000);
