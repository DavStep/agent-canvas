// Real Chromium File, bitmap decoding, React input handlers and submit paths.
// Only the native bridge and provider are stand-ins. All pixels are synthetic.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { screenshot, screenshotRef } from '../../../fixtures/screenshot.ts';
import { providerImages } from '../../../server/engines/providerImages.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const fixture = `
import { createRoot } from 'react-dom/client';
import { Composer } from './web/src/chat/Composer.tsx';
import { NewSessionDialog } from './web/src/newSession/NewSessionDialog.tsx';
const root = createRoot(document.querySelector('#root'));
window.draw = (chat, key) => root.render(chat
  ? <Composer key={key} draftId={key} provider="codex" blocked={null} running={false} models={[]} model={null}
    modes={[]} mode="" onSend={window.send} onStop={()=>{}} onMode={()=>{}} onModel={()=>{}}/>
  : <NewSessionDialog key={key} sessions={[]} layout={{version:1,zones:[],assignments:{}}} cwd="/work/alpha"
    onClose={()=>{}} onStarted={()=>{}}/>);
`;

it.skipIf(!testBrowserReady())('submits original PNGs from paste, drop and picker in chat and New session, including Retry', async () => {
  const root = path.resolve(import.meta.dirname, '../../..');
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 650 } });
    page.setDefaultTimeout(4000);
    const bundle = await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, outdir: 'out',
      bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
    const samples = [screenshot(1920, 909), screenshot(1920, 911), screenshot()];
    expect(samples[0]!.length).toBeLessThan(5 * 1024 ** 2);
    expect(samples[1]!.length).toBeGreaterThan(5 * 1024 ** 2);
    let buffer = samples[0]!;
    await page.route('http://localhost/**', route => route.fulfill(route.request().url().endsWith('image.png')
      ? { contentType: 'image/png', body: buffer, headers: { 'cache-control': 'no-store' } }
      : { contentType: 'text/html', body: '<!doctype html><body><div id="root"></div></body>' }));
    await page.goto('http://localhost/');
    await page.evaluate(() => {
      const w = window as any;
      w.received = [];
      w.send = async (text: string, images: {dataUrl:string}[]) => {
        const bytes = await (await fetch(images[0]!.dataUrl)).arrayBuffer();
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        w.received.push(Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''));
        if (w.received.length === 1) throw new Error('Temporary failure');
      };
      w.canvasFiles = { pathForFile: (f: File) => f.name === 'image.png' ? '' : '/work/' + f.name };
      w.canvas = { newSession: async (r: any) => { await w.send(r.text, r.images); return 'card'; },
        existingFolders: async (paths: string[]) => paths,
        options: async () => ({ models: [{id:'default',label:'Default',isDefault:true}], model:'default', effort:null, modes:[{id:'default',label:'Ask'}], mode:'default' }),
        getSettings: async () => ({ agentConnection:'claude-login',defaults:{},shownModels:{claude:null,codex:null},acpPresets:[],acpAgents:[] }) };
    });
    for (const file of ['theme.css','app.css','chat/chat.css','overlays.css','micro/micro.css','safety/safety.css']) {
      await page.addStyleTag({ path: path.join(root, 'web/src', file) });
    }
    await page.addStyleTag({ content: '#root{width:480px;margin:100px auto}' });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
    const expected: string[] = [];
    for (const chat of [true, false]) for (const [i, mode] of ['paste','drop','pick'].entries()) {
      const key = (chat ? 'chat-' : 'new-') + mode;
      await page.evaluate(({chat,key}) => (window as any).draw(chat,key), {chat,key});
      if (!chat) await page.getByRole('radio', { name: 'Claude', exact: true }).click();
      const field = page.locator('textarea');
      await field.fill('Check this screenshot');
      buffer = samples[[1, 0, 2][i]!]!;
      if (mode === 'pick') await page.locator('input[type=file]').setInputFiles({ name: 'large shot.png', mimeType: 'image/png', buffer });
      else await field.evaluate(async (el, action) => {
        const files = new DataTransfer();
        files.items.add(new File([await (await fetch('/image.png')).blob()], action === 'paste' ? 'image.png' : 'screen.png', {type: action === 'paste' ? 'image/png' : ''}));
        el.dispatchEvent(action === 'paste' ? new ClipboardEvent('paste', { clipboardData: files, bubbles:true })
          : new DragEvent('drop', { dataTransfer: files, bubbles:true }));
      }, mode);
      await page.locator('.img-thumb img').evaluate((img: HTMLImageElement) => img.decode());
      if (process.env.CHAT_IMAGE_SHOTS && mode === 'pick')
        await page.screenshot({ path: path.join(process.env.CHAT_IMAGE_SHOTS, key + '.png') });
      const hash = createHash('sha256').update(buffer).digest('hex');
      expected.push(hash);
      if (chat) await field.press('Enter');
      else await page.getByRole('button', {name:'Start', exact:true}).click();
      if (expected.length === 1) {
        await page.getByText('Retry', { exact: true }).click();
        expected.push(hash);
      }
      await page.waitForFunction(n => (window as any).received.length === n, expected.length);
      expect(await page.evaluate(() => (window as any).received)).toEqual(expected);
    }
    await page.evaluate(() => (window as any).draw(true, 'invalid'));
    const huge = screenshot(3, 2);
    huge.writeUInt32BE(16000, 16);
    huge.writeUInt32BE(16000, 20);
    for (const [bad, error] of [[huge, '36 megapixels'], [buffer.subarray(0, 32), 'Cannot decode']] as const) {
      await page.locator('input[type=file]').setInputFiles({ name:'bad.png', mimeType:'image/png', buffer: bad });
      await page.getByText(error, {exact:false}).waitFor();
      expect(await page.locator('.img-thumb').count()).toBe(0);
    }
    if (process.platform === 'darwin') {
      for (const noise of [false, true]) {
        const [copy] = await providerImages([screenshotRef(3000, 1800, noise)], {claude:true});
        expect(copy!.mime).toBe(noise ? 'image/jpeg' : 'image/png');
        expect(copy!.dataUrl.length).toBeLessThan(10_000_030);
        buffer = Buffer.from(copy!.dataUrl.split(',')[1]!, 'base64');
        const pixels = await page.evaluate(async () => {
          const bitmap = await createImageBitmap(await (await fetch('/image.png')).blob());
          const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
          ctx.drawImage(bitmap,0,0);
          return [bitmap.width, bitmap.height, ...ctx.getImageData(50, 50, 1, 1).data, ...ctx.getImageData(2500, 50, 1, 1).data];
        });
        expect(pixels.slice(0, 2)).toEqual([3000, 1800]);
        for (const [i, v] of [32, 64, 192, 255, 240, 240, 240, 255].entries())
          expect(Math.abs(pixels[i + 2]! - v)).toBeLessThanOrEqual(noise ? 4 : 0);
      }
    }
  } finally { await browser.close(); }
}, 35000);
