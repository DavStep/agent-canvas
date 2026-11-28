// Captures voicestage's call layer, globe and composer for the visual port.
import { chromium } from 'playwright';
import fs from 'node:fs';
const ROOT = process.argv[2];
const b = await chromium.launch({ channel: 'chrome' });
for (const theme of ['dark', 'light']) {
  const OUT = `${ROOT}/${theme}`; fs.mkdirSync(`${OUT}/frames`, { recursive: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: theme });
  await ctx.addInitScript((t) => localStorage.setItem('voicestage-theme', t), theme);
  const p = await ctx.newPage();
  const shot = (name, sel) => (sel ? p.locator(sel).first() : p).screenshot({ path: `${OUT}/${name}.png` });
  const status = () => p.locator('.vcl-status span').textContent();
  const waitStatus = async (re) => { for (let i = 0; i < 200; i++) { if (re.test(await status())) return; await p.waitForTimeout(50); } };

  // ---- composer (home page, no key: ?preview without a view) ----
  await p.goto('http://localhost:8787/?preview');
  const comp = p.locator('.composer').first();
  await comp.waitFor();
  await comp.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await shot('composer-empty', '.composer');
  await shot('home-assistant', '.assistant-head ~ .composer, .composer >> xpath=..');
  await comp.locator('textarea').focus();
  await shot('composer-focused', '.composer');
  await comp.locator('textarea').fill('Where did my money go last month?');
  await shot('composer-text', '.composer');
  await comp.locator('textarea').fill('');
  await p.mouse.move(0, 0);
  await comp.locator('.mic').hover();
  await p.waitForTimeout(200);
  await shot('composer-mic-hover', '.composer');

  // ---- the layer, docked ----
  await p.goto('http://localhost:8787/?preview=layer');
  await p.waitForSelector('.vcl-globe canvas');
  await p.waitForTimeout(150);
  await shot('layer-docked-connecting', '.lci');
  await waitStatus(/Speaking/);
  await p.waitForTimeout(500);
  await shot('globe-speaking', '.vcl-globe');
  for (let i = 0; i < 10; i++) { await shot(`frames/speaking-${i}`, '.vcl-globe'); await p.waitForTimeout(100); }
  await waitStatus(/Listening/);
  await p.waitForTimeout(900);
  await shot('globe-listening', '.vcl-globe');
  await shot('layer-docked-listening', '.lci');
  for (let i = 0; i < 10; i++) { await shot(`frames/listening-${i}`, '.vcl-globe'); await p.waitForTimeout(100); }
  await waitStatus(/Thinking/);
  await p.waitForTimeout(600);
  await shot('globe-thinking', '.vcl-globe');
  await waitStatus(/Showing/);
  await p.waitForTimeout(300);
  await shot('globe-acting', '.vcl-globe');
  await shot('page-acting');
  await waitStatus(/Speaking/);
  await p.waitForTimeout(2500);
  await shot('globe-speaking-later', '.vcl-globe');
  await waitStatus(/Listening/);
  await p.click('.vcl [data-v="mute"]');
  await p.waitForTimeout(1200);
  await shot('globe-muted', '.vcl-globe');
  await shot('layer-docked-muted', '.lci');
  await p.click('.vcl [data-v="mute"]');
  // fullscreen
  await p.click('[data-lci="full"]');
  await p.waitForTimeout(1200);
  await shot('layer-fullscreen');
  await p.click('[data-lci="full"]');
  await p.waitForTimeout(500);
  // ended, for a reason
  await p.evaluate(() => window.wren.call.hangUp('The connection dropped.'));
  await p.waitForTimeout(1000);
  await shot('layer-docked-ended', '.lci');
  await shot('globe-ended', '.vcl-globe');
  await ctx.close();
}
await b.close();
