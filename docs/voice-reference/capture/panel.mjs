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
  const status = () => p.locator('.vcp-status span').first().textContent();
  const waitStatus = async (re) => { for (let i = 0; i < 300; i++) { if (re.test(await status())) return; await p.waitForTimeout(50); } };
  await p.goto('http://localhost:8787/?preview=panel');
  await p.waitForSelector('.vcp-disc svg');
  await p.waitForTimeout(200);
  await shot('panel-connecting', '.lci');
  await waitStatus(/Speaking/); await p.waitForTimeout(700);
  await shot('panel-speaking', '.lci');
  await shot('disc-speaking', '.vcp-disc');
  for (let i = 0; i < 12; i++) { await shot(`frames/disc-speaking-${i}`, '.vcp-disc'); await p.waitForTimeout(120); }
  await waitStatus(/Listening/); await p.waitForTimeout(1200);
  await shot('panel-listening', '.lci');
  await shot('panel-composer-listening', '.vcp-composer');
  await waitStatus(/Thinking/); await p.waitForTimeout(700);
  await shot('panel-thinking', '.lci');
  for (let i = 0; i < 8; i++) { await shot(`frames/disc-thinking-${i}`, '.vcp-disc'); await p.waitForTimeout(150); }
  await waitStatus(/Showing/); await p.waitForTimeout(500);
  await shot('page-acting');
  await waitStatus(/Speaking/); await p.waitForTimeout(3000);
  await shot('panel-speaking-later', '.lci');
  await shot('panel-composer-speaking', '.vcp-composer');
  await waitStatus(/Listening/);
  await p.click('.vcp [data-v="mute"]'); await p.waitForTimeout(800);
  await shot('panel-muted', '.lci');
  await p.click('.vcp [data-v="mute"]');
  await p.click('[data-lci="full"]'); await p.waitForTimeout(1000);
  await shot('panel-fullscreen');
  await p.click('[data-lci="full"]'); await p.waitForTimeout(500);
  await p.evaluate(() => window.wren.call.hangUp('The connection dropped.'));
  await p.waitForTimeout(900);
  await shot('panel-ended', '.lci');
  await ctx.close();
}
await b.close();
