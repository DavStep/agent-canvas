// Live words in the installed app's call composer, mid-utterance. node heard.mjs <outdir> mic|inject
//  mic:    the installed listener hears a sentence played through the speakers with `say`.
//  inject: the demo's stand-in listener (AGENT_CANVAS_DEMO_LISTENER=1); partials are pushed down the
//          real voice:heard channel from the main process.
import { _electron as electron } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [OUT, how] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const env = { ...process.env, AGENT_CANVAS_HIDDEN: '1', ...(how === 'inject' ? { AGENT_CANVAS_DEMO_LISTENER: '1' } : {}) };
const app = await electron.launch({ executablePath: '/Applications/Agent canvas.app/Contents/MacOS/Agent canvas', args: ['--demo'], env });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 900); });
console.log('version', await app.evaluate(({ app }) => app.getVersion()));
await page.locator('article.card').first().waitFor();
await page.getByTestId('agent-orb').click();
await page.getByTestId('composer-mic').click();
const layer = page.getByTestId('call-layer');
console.log('listenWith', await page.evaluate(() => window.agentCanvasVoice?.call.state.listenWith));
await layer.locator('.call-status.is-listening').waitFor({ timeout: 20000 });
const heard = layer.locator('.call-heard');
const seen = [];
const snap = async (i) => {
  const t = (await heard.textContent()) ?? '';
  const partial = await heard.evaluate((el) => el.classList.contains('is-partial'));
  seen.push({ i, t, partial });
  if (partial && t) await page.locator('.chat-screen.is-agent').screenshot({ path: `${OUT}/${how}-${String(i).padStart(2, '0')}.png` });
};
if (how === 'mic') {
  await page.waitForTimeout(800);
  const say = spawn('say', ['[[volm 0.55]] What I meant more is an overview of my card spend']);
  const done = new Promise((r) => say.on('exit', r));
  for (let i = 0; i < 40; i++) { await snap(i); await page.waitForTimeout(200); }
  await done;
} else {
  const words = 'What I meant more is an overview of my card spend'.split(' ');
  for (let n = 1; n <= words.length; n++) {
    await app.evaluate(({ BrowserWindow }, text) => { BrowserWindow.getAllWindows()[0].webContents.send('voice:heard', { type: 'partial', text }); }, words.slice(0, n).join(' '));
    await page.waitForTimeout(120);
    await snap(n);
  }
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('voice:heard', { type: 'final', text: 'What I meant more is an overview of my card spend.' }); });
}
await page.waitForTimeout(1600);
await page.locator('.chat-screen.is-agent').screenshot({ path: `${OUT}/${how}-final.png` });
seen.push({ final: await heard.textContent(), partial: await heard.evaluate((el) => el.classList.contains('is-partial')) });
fs.writeFileSync(`${OUT}/${how}-seen.json`, JSON.stringify(seen, null, 1));
console.log(JSON.stringify(seen.filter((s) => s.t || s.final)));
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
