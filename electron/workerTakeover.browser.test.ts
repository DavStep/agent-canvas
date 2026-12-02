// The actual chat footer crosses the renderer bridge and main-process handlers. Only the provider
// transport, session discovery and Electron window are fixtures. RunStore writes a real queue.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, it, vi } from 'vitest';
import { chromiumLaunchOptions } from '../server/browser/driver.ts';
import { BrowserInstaller } from '../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../server/browser/testBrowser.ts';
import { RunScheduler } from '../server/runs/scheduler.ts';
import { CodexEngine } from '../server/engines/codex/engine.ts';
import { FakeAppServer, THREAD_ID } from '../server/engines/codex/fakeAppServer.ts';
import { SafetyDesk } from '../server/safety/desk.ts';
import { session } from '../web/src/testSession.ts';
import { ChatHub, chatRouter } from './chats.ts';
import { checkout, fixture, sourceId } from './workerTakeover.fixture.ts';

const renderer = `
import { createRoot } from 'react-dom/client';
import { ChatScreen } from './web/src/chat/ChatScreen.tsx';
const root = createRoot(document.body);
let selection = 'claude-worker';
window.refresh = async () => {
  const sessions = await window.cards();
  root.render(<ChatScreen sessions={sessions} sessionId={selection} mode="panel" panelWidth={440}
    now={10000} accounts={null} layout={{version:1,zones:[],assignments:{}}} banners={{claude:null,codex:null}}
    onOpen={id => { selection = id; window.refresh(); }} onBack={() => {}} onMode={() => {}}
    onNewSession={() => {}} onProfile={() => {}} onPanelResize={() => {}} />);
};
window.refresh();
`;

it.skipIf(!testBrowserReady())('owner previews, cancels, then confirms a Claude handoff and releases the original QA once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-replacement-ui-'));
  const { store, service, handlers, state, cards } = await fixture(path.join(dir, 'runs.json'));
  const fake = new FakeAppServer();
  fake.handlers['thread/name/set'] = () => ({});
  const engine = new CodexEngine({ codexPath:'/fake/codex', spawn:fake.spawn, elsewhere:() => false, home:'/fixture' });
  const desk = new SafetyDesk({ provider: () => 'codex', coordinator: () => false, saved: () => ({mode:null}),
    save: async () => {}, own: async () => 'auto', apply: async () => ({mode:'auto'}) });
  const codex = 'codex:' + THREAD_ID;
  const qaId = 'codex:qa';
  cards.delete('qa');
  cards.set(qaId, session({ id: qaId, provider: 'codex', name: 'Verify settings', folder: 'app' }));
  const chats = new ChatHub({ route: chatRouter(id => cards.get(id)?.provider, { codex: engine, claude: engine, acp: engine }),
    stream: () => () => {} });
  const qa = store.queue({ target:{kind:'session', id:qaId}, after:[sourceId], prompt:'Verify the migration', handOff:true, by:'owner' });
  const qaSends = () => fake.requests('turn/start').filter(r => r.threadId === 'qa').map(r => r.input[0].text);
  const scheduler = new RunScheduler({ store, now:() => 20000, sessions:() => [...cards.values()],
    launch: async (run, text) => {
      const op = store.takeovers().find(t => t.run === run.id);
      if (!op) {
        expect(run.id).toBe(qa.id);
        if (run.target.kind !== 'session') throw new Error('Expected an existing QA chat');
        await chats.sendToChat(run.target.id, text, [], async () => {}, true);
        return run.target.id;
      }
      return service.launch(op, run, text, async (req, options) => {
        const approved = await desk.start(req, options.by);
        const native = await engine.start(approved.req, options);
        cards.set(codex, session({ id:codex, provider:'codex', name:'Repair settings', state:'working', folder:'app' }));
        return 'codex:' + native;
      });
    },
  });
  const exe = await new BrowserInstaller({ dir:TEST_BROWSER_DIR, canDownload:false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(exe!));
  try {
    const page = await browser.newPage({ viewport:{width:1100,height:700} });
    page.setDefaultTimeout(4000);
    page.on('pageerror', error => console.error(error));
    const root = path.resolve(import.meta.dirname, '..');
    const bundle = await build({ stdin:{ contents:renderer, loader:'tsx', resolveDir:root }, bundle:true, write:false, jsx:'automatic',
      format:'esm', define:{ 'process.env.NODE_ENV':'"production"' }, loader:{'.css':'empty','.png':'dataurl','.webp':'empty','.svg':'dataurl'} });
    await page.route('http://fixture.test/', r => r.fulfill({contentType:'text/html', body:'<!doctype html><body class="app has-panel" style="--panel-w:380px;height:100vh"></body>'}));
    await page.goto('http://fixture.test/');
    for (const [k, fn] of Object.entries(handlers)) await page.exposeFunction(k, fn);
    await page.exposeFunction('cards', () => [...cards.values()].map(s => service.decorate(s)));
    await page.exposeFunction('openFixture', (id: string) => id === sourceId ? state : { ...state, sessionId:id, provider:'codex', title:'Repair settings', items:[] });
    await page.evaluate(() => {
      Object.assign(window, {canvas: { ...Object.fromEntries(['previewTakeover','confirmTakeover','retryTakeover'].map(k => [k, Reflect.get(window,k)])),
        openChat:Reflect.get(window,'openFixture'), closeChat:() => {}, onChat:() => () => {}, canOpenInEditor:async () => false }});
    });
    for (const css of ['theme.css','app.css','chat/chat.css','components/boardShell.css','sidePanel.css']) await page.addStyleTag({path:path.join(root,'web/src',css)});
    await page.addScriptTag({ type:'module', content:bundle.outputFiles[0]!.text });
    const preview = page.getByRole('button', {name:'Continue with Codex'});
    await preview.click();
    const exact = await page.getByLabel('Exact message to Codex').textContent();
    expect(exact).toContain('Preserve existing preferences.');
    expect(exact).toContain('parser now preserves defaults');
    await page.getByRole('listitem').filter({hasText:'Verify settings'}).waitFor();
    expect(fake.requests('turn/start')).toHaveLength(0);
    await page.getByRole('button', {name:'Cancel', exact:true}).click();
    expect(store.takeovers()).toHaveLength(0);
    await preview.press('Enter');
    const confirm = page.getByRole('button',{name:'Confirm handoff'});
    await confirm.waitFor();
    const region = page.getByRole('region', {name:'Worker handoff'});
    expect((await region.boundingBox())!.width).toBeLessThanOrEqual(380);
    const evidence = process.env.TAKEOVER_EVIDENCE;
    if (evidence) {
      await confirm.scrollIntoViewIfNeeded();
      await page.getByRole('complementary', {name:'Chat panel'}).screenshot({path:path.join(evidence,'handoff-preview.png')});
    }
    await confirm.click();
    await vi.waitFor(() => expect(store.takeovers()[0]?.target).toBe(codex));
    expect(fake.requests('thread/start')).toMatchObject([{cwd:checkout, permissions:'agent-canvas-strict'}]);
    expect(fake.requests('turn/start')).toMatchObject([{threadId:THREAD_ID, clientUserMessageId:store.takeovers()[0]!.run,
      input:[{type:'text',text:exact}], approvalPolicy:'untrusted', permissions:'agent-canvas-strict'}]);
    expect(store.run(qa.id)).toMatchObject({ id:qa.id, after:[codex], state:'waiting' });
    const refresh = () => page.evaluate(() => Reflect.get(window, 'refresh')());
    await refresh();
    const open = page.getByRole('button',{name:'Open Codex chat'});
    await open.waitFor();
    if (evidence) await page.getByRole('region', {name:'Worker handoff'}).screenshot({path:path.join(evidence,'handoff-accepted.png')});
    await open.click();
    await page.getByRole('button',{name:'Open Claude chat'}).waitFor();
    Object.assign(cards.get(sourceId)!, { state:'idle', need:null, lastAnswer:'Wrong old answer', stateSince:15000 });
    scheduler.tick();
    expect(qaSends()).toEqual([]);
    Object.assign(cards.get(codex)!, { state:'needs_you', need:'reply', rawStatus:'completed', lastAnswer:'Migration passes.', stateSince:18000 });
    scheduler.tick();
    await vi.waitFor(() => expect(store.run(qa.id)?.state).toBe('started'));
    scheduler.tick();
    expect(qaSends()).toEqual(['Verify the migration\n\nUpstream result from "Repair settings":\nMigration passes.']);
  } finally {
    await browser.close();
    await scheduler.stop();
    await engine.stop();
    await fs.rm(dir, { recursive:true, force:true });
  }
}, 20000);
