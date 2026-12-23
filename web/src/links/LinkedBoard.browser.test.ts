import { build } from 'esbuild';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const fixture = `
import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import { Canvas } from './components/Canvas.tsx';
import { BoardShell } from './components/BoardShell.tsx';
import { ZoneFocus, useZoneFocus } from './canvas/zoneFocus.ts';
import { usePanZoom } from './canvas/usePanZoom.ts';
import { zoneActivity } from './canvas/zoneActivity.ts';
import { session } from './testSession.ts';
import './theme.css';
import './app.css';
import './chat/chat.css';
import './board/board.css';
import './components/boardShell.css';
import './micro/micro.css';
import './links/links.css';
import './agent/agent.css';
import './motion.css';

const names = ['W1 shell','W2 controls','W3 interiors','W4 outdoor scenes'];
const workers = names.map((name,i) => session({id:'w'+i, name, state:'needs_you', need:'interrupted',
  interruption:{kind:'error', reason:'Unable to finish the animation pass'}, model:'Codex', provider:'codex'}));
const gate = session({id:'gate', name:'Review animation inventory'});
const zone = {id:'folder:a',name:'Animation studio',kind:'folder',folder:'a',path:'/work/a',x:0,y:0,hueIndex:1,size:{width:1240,minHeight:250}};
const other = {id:'other',name:'Other project',kind:'custom',folder:null,x:1430,y:0,hueIndex:2};
const layout = {zones:[zone,other],assignments:{}};
const conversations = {messages:{},pins:['pin','w1'],attentionMarks:['w2'],manualZones:[]};
localStorage.setItem('agent-canvas.conversation-order',JSON.stringify(conversations));
const run = {id:'inventory',folder:'a',node:'gate',target:{kind:'session',id:'gate'},mode:'all',status:'blocked',
  board:{zoneId:zone.id,title:'Animation inventory and plan'},reason:'Waiting for the animation passes',
  edges:workers.map(s=>({from:s.id,state:'interrupted'})),by:'orchestrator',prompt:'Review'};
const launches = workers.map(s=>({...run,id:'launch-'+s.id,node:s.id,target:{kind:'session',id:s.id},board:undefined,status:'started',edges:[]}));
const saved={columns:[['w0','pin'],['w1','work'],['w2','idle'],['w3','gate']],earlier:[],
  frames:{w2:{width:310,height:270,left:80,top:-50,outside:true}}};
if (!localStorage.slots) localStorage.slots=JSON.stringify(saved);
const slots=JSON.parse(localStorage.slots);
const noop=()=>{};
function Fixture(){
  const [state,update]=useState('error');
  const [request,jump]=useState(null);
  const [selected,select]=useState(null);
  const cards=[...workers.map(s=>state==='working'?{...s,state:'working',need:null,interruption:undefined}:s),
    gate,session({id:'pin',name:'Pinned art direction'}),session({id:'work',name:'Review character poses',state:'working'}),
    session({id:'idle',name:'Collect reference images'})];
  const groups=[{zone,cards},{zone:other,cards:[]}];
  const runs=state==='missing'?launches:[...launches,state==='working'?{...run,status:'waiting',edges:run.edges.map(e=>({...e,state:'working'}))}:run];
  if(state==='external') runs.push({...launches[0],id:'outside',node:'work',edges:[{from:'w0',state:'working'}]});
  const scope=useZoneFocus(groups,true,noop,zoneActivity(cards,{...layout,assignments:Object.fromEntries(cards.map(s=>[s.id,zone.id]))}));
  const ws=useRef(null), view=usePanZoom(ws);
  window.controls={view,choose:scope.choose,update,jump,select};
  return <ZoneFocus.Provider value={scope}><BoardShell zones={layout.zones} groups={groups} sessions={cards}
    connected view={view} accounts={null} removedZones={[]} onSearchHits={noop} onBoard={()=>scope.choose(null)}>
    <div className="canvas-area"><main className="workspace" ref={ws}><div className="workspace-grid"/>
      <Canvas groups={groups} sessions={cards} layout={layout} runs={runs} view={view} now={5000}
        selectedId={selected} onSelect={select} request={request} onRequestDone={()=>jump(null)}
        conversations={conversations} cardSlots={id=>id===zone.id?slots:undefined} onLayoutOp={async()=>{}}/>
    </main></div>
  </BoardShell></ZoneFocus.Provider>;
}
createRoot(document.querySelector('.app')).render(<Fixture/>);
`;

it.skipIf(!testBrowserReady())('folds launched workers and returns to the calling camera and group', async () => {
  const bundle = await build({
    stdin: { contents: fixture, loader: 'tsx', resolveDir: path.resolve(import.meta.dirname, '..') },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.woff2':'dataurl' },
  });
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion:'reduce' });
    page.setDefaultTimeout(6000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://canvas.test/**', route => {
      const file = bundle.outputFiles.find(f => route.request().url().endsWith(path.basename(f.path)));
      return route.fulfill(file ? { body:Buffer.from(file.contents),contentType:file.path.endsWith('.css')?'text/css':'text/javascript' }
        : { contentType:'text/html',body:'<!doctype html><html class="desktop"><link rel="stylesheet" href="stdin.css"><div id="root"><div class="app" data-glass-zones></div></div><script type="module" src="stdin.js"></script></html>' });
    });
    const group = page.locator('[data-linked-run]');
    const view = page.locator('.linked-view');
    const open = async () => {
      await page.goto('http://canvas.test/');
      await group.waitFor();
      await page.evaluate(async () => { await document.fonts.ready; });
    };
    const capture = async (name: string) => {
      const dir = process.env.CANVAS_LINKED_SHOTS;
      if (dir) await page.screenshot({path:path.join(dir,name+'.png')});
    };
    await page.addInitScript(() => localStorage.setItem('agent-canvas:view',JSON.stringify({x:260,y:89,k:.84})));
    const camera = () => page.locator('.board').evaluate(el => (el as HTMLElement).style.transform);
    const update = (state: string) => page.evaluate(value => (window as any).controls.update(value), state);
    const inside = view.locator('[data-card-id]');
    const back = view.getByRole('button', { name: 'Back to All zones' });
    const checkParent = async () => {
      await group.waitFor();
      expect(await group.count()).toBe(1);
      expect(await group.textContent()).toContain('5 sessions');
      expect(await group.textContent()).toContain('Needs you');
      expect(await page.locator('.board [data-card-id^=w]:not([data-card-id=work]), .board [data-card-id=gate]').count()).toBe(0);
      expect(await page.locator('.board [data-card-id=pin] .chat-pin').count()).toBe(1);
      expect(await page.locator('.board [data-card-id=work], .board [data-card-id=idle]').count()).toBe(2);
      expect(await page.locator('.board .link-line').count()).toBe(0);
    };
    const returned = async (from: string) => {
      await view.waitFor({state:'detached'});
      await expect.poll(camera).toBe(from);
      expect(await group.evaluate(el => document.activeElement === el)).toBe(true);
      await checkParent();
    };
    await open();
    await checkParent();
    const pin = (await page.locator('.board [data-card-id=pin]').boundingBox())!;
    const summary = (await group.boundingBox())!;
    // The saved worker frame cannot reserve space or push the group down a row.
    expect(summary.y).toBeCloseTo(pin.y);
    expect(summary.x - pin.x - pin.width).toBeCloseTo(24 * .84);
    await capture('after-parent');
    const all = await camera();
    await group.click();
    await back.waitFor();
    expect(await back.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await page.locator('.board-overview').isVisible()).toBe(false);
    expect(await inside.evaluateAll(els => els.map(el => el.getAttribute('data-card-id')).sort())).toEqual(['gate','w0','w1','w2','w3']);
    expect(await view.locator('.linked-tracks .track-line').count()).toBe(4);
    expect(await view.locator('[data-card-id=w1] .chat-pin').count()).toBe(1);
    expect(await view.locator('[data-card-id=w2] .attention-mark').count()).toBe(1);
    await capture('after-inside');
    await inside.first().click();
    await view.locator('.is-selected').waitFor();
    await page.keyboard.press('Escape');
    expect(await view.isVisible()).toBe(true);
    await page.evaluate(() => (window as any).controls.select(null));
    await view.locator('.linked-title').click();
    await page.keyboard.press('Escape');
    await view.locator('.linked-title').waitFor();
    await inside.first().click({button:'right'});
    await page.locator('.card-menu').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.card-menu').waitFor({state:'hidden'});
    await page.evaluate(() => document.body.appendChild(document.createElement('dialog')).showModal());
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({state:'hidden'});
    await back.click();
    await returned(all);
    // A left panel occupies part of the workspace, including the old Back position.
    await page.locator('.canvas-area').evaluate(area => {
      const explorer = document.createElement('aside');
      explorer.className = 'explorer side-panel';
      explorer.style.cssText = 'position:absolute;left:226px;width:280px;height:100%;';
      (area as HTMLElement).style.setProperty('--left-stack', '288px');
      area.prepend(explorer);
    });
    await group.click();
    const panel = await page.locator('.explorer').boundingBox();
    expect((await back.boundingBox())!.x).toBeGreaterThan(panel!.x + panel!.width);
    await back.click();
    await page.locator('.explorer').evaluate(el => {
      el.parentElement!.style.removeProperty('--left-stack');
      el.remove();
    });
    await returned(all);
    await update('external');
    await page.locator('.board .link-line[data-run=outside] .link-path[d]').waitFor({state:'attached'});
    await update('working');
    await group.getByText(/4 working/).waitFor();
    expect(await page.locator('.board .link-line').count()).toBe(0);
    await update('error');
    await checkParent();
    await open();
    await checkParent();
    await page.locator('[data-zone-id="folder:a"] > .zone-label').dblclick();
    await page.locator('.zone.is-bare').waitFor();
    const initialZoom = await page.evaluate(() => (window as any).controls.view.transform.k);
    await page.mouse.move(930,520);
    await page.mouse.wheel(31,17);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0,48);
    await page.keyboard.up('Control');
    await expect.poll(camera).not.toBe(all);
    await page.waitForFunction(k => (window as any).controls.view.transform.k < k, initialZoom);
    const focused = await camera();
    const box = await group.boundingBox();
    await group.click();
    const home = view.getByRole('button',{name:'Back to Animation studio'});
    await home.waitFor();
    await capture('focused-inside');
    // Perturb the covered camera and check the real return transform.
    await page.evaluate(() => (window as any).controls.view.glideTo({x:30,y:20,k:1.2}));
    await page.keyboard.press('Escape');
    await returned(focused);
    expect(await group.boundingBox()).toEqual(box);
    await capture('focused-return');
    await page.evaluate(() => (window as any).controls.jump({kind:'card',id:'w2'}));
    await view.locator('[data-card-id=w2]:focus').waitFor();
    await page.mouse.click(650,550);
    await page.keyboard.press('Escape');
    await returned(focused);
    await group.click();
    await home.waitFor();
    await update('missing');
    await view.waitFor({state:'detached'});
    const restored = page.locator('.board [data-card-id=w2]');
    await restored.waitFor();
    expect(await restored.evaluate((el: HTMLElement) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.style.height])).toEqual([80, -50, 232, '']);
    await update('error');
    await checkParent();
    // A direct jump from a different project has no group button in the
    // originating zone. Preserve that zone and its view and focus its picker.
    await page.evaluate(() => (window as any).controls.choose('other'));
    await page.locator('.zone.is-bare[data-zone-id=other]').waitFor();
    const other = await camera();
    await page.evaluate(() => (window as any).controls.jump({kind:'card',id:'w1'}));
    await view.getByRole('button',{name:'Back to Other project'}).click();
    await view.waitFor({state:'detached'});
    expect(await camera()).toBe(other);
    expect(await page.locator('button.board-zone-picker:focus').count()).toBe(1);
    await page.evaluate(() => (window as any).controls.choose('folder:a'));
    await group.waitFor();
    await page.setViewportSize({width:1100,height:700});
    await page.getByRole('button', {name:'Toggle Sessions sidebar'}).click();
    const narrow = await camera();
    await page.emulateMedia({reducedMotion:'no-preference'});
    await group.click();
    await home.waitFor();
    const titleTab = await page.locator('.board-window-drag').boundingBox();
    expect((await home.boundingBox())!.x).toBeGreaterThan(titleTab!.x + titleTab!.width);
    await page.evaluate(() => (window as any).controls.view.glideTo({x:160,y:21,k:1.2}));
    await expect.poll(camera).not.toBe(narrow);
    await home.click();
    await returned(narrow);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 30000);
