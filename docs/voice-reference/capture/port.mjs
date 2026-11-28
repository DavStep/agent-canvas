// Captures Agent canvas's call view and composer in the same states as the voicestage references.
// node port.mjs <checkout> <outdir> [--installed]
import { _electron as electron } from 'playwright';
import fs from 'node:fs';
const [root, OUT] = process.argv.slice(2);
const installed = process.argv.includes('--installed');
fs.mkdirSync(`${OUT}/frames`, { recursive: true });
const app = await electron.launch(installed
  ? { executablePath: '/Applications/Agent canvas.app/Contents/MacOS/Agent canvas', args: ['--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } }
  : { cwd: root, args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 900); });
await page.reload();
await page.locator('article.card').first().waitFor();
await page.waitForTimeout(800);
const shot = (name, loc) => (loc ? page.locator(loc).first() : page).screenshot({ path: `${OUT}/${name}.png`, animations: 'allow' });
const status = () => page.getByTestId('call-status').textContent().catch(() => '');
const waitStatus = async (re) => { for (let i = 0; i < 400; i++) { if (re.test(await status())) return; await page.waitForTimeout(50); } console.log('timeout', re); };
console.log('version', await app.evaluate(({ app }) => app.getVersion()));

// composer
await page.getByTestId('agent-orb').click();
const comp = page.locator('.chat-screen.is-agent .composer').first();
await comp.waitFor();
await page.mouse.move(5, 5);
await page.locator('.chat-screen.is-agent .cp-field').blur();
await page.waitForTimeout(500);
await shot('panel-idle', '.chat-screen.is-agent');
await shot('composer-empty', '.chat-screen.is-agent .composer');
await page.locator('.chat-screen.is-agent .cp-field').focus();
await shot('composer-focused', '.chat-screen.is-agent .composer');
await page.locator('.chat-screen.is-agent .cp-field').fill('What needs me right now?');
await shot('composer-text', '.chat-screen.is-agent .composer');
await page.locator('.chat-screen.is-agent .cp-field').fill('');
await page.getByTestId('composer-mic').hover();
await page.waitForTimeout(250);
await shot('composer-mic-hover', '.chat-screen.is-agent .composer');
await page.mouse.move(5, 5);

// the call
const layer = '[data-testid="call-layer"]';
await page.evaluate(() => void window.agentCanvasVoice.preview());
await page.locator(layer).waitFor();
await page.waitForTimeout(150);
await shot('call-connecting', '.chat-screen.is-agent');
await waitStatus(/Speaking/); await page.waitForTimeout(700);
await shot('call-speaking', '.chat-screen.is-agent');
await shot('disc-speaking', '.call-avatar');
for (let i = 0; i < 12; i++) { await shot(`frames/disc-speaking-${i}`, '.call-avatar'); await page.waitForTimeout(120); }
await waitStatus(/Listening/); await page.waitForTimeout(250);
await shot('call-listening', '.chat-screen.is-agent');
await shot('call-composer-listening', '.call-composer');
await waitStatus(/Thinking/); await page.waitForTimeout(300);
await shot('call-thinking', '.chat-screen.is-agent');
for (let i = 0; i < 8; i++) { await shot(`frames/disc-thinking-${i}`, '.call-avatar'); await page.waitForTimeout(150); }
await page.waitForSelector('[data-testid="stage-pointer"][data-shown="yes"]', { state: 'attached', timeout: 20000 }).catch(() => console.log('no pointer shown'));
await page.waitForTimeout(900);
await shot('page-pointing');
await shot('agent-button-call', '[data-testid="agent-orb"]');
await waitStatus(/Speaking/); await page.waitForTimeout(1500);
await shot('call-speaking-later', '.chat-screen.is-agent');
await shot('call-composer-speaking', '.call-composer');
await page.getByTestId('call-mute').click(); await page.waitForTimeout(700);
await shot('call-muted', '.chat-screen.is-agent');
await page.getByTestId('call-mute').click();
await page.getByRole('button', { name: 'Full screen call' }).click(); await page.waitForTimeout(900);
await shot('call-fullscreen');
await page.getByRole('button', { name: 'Dock the call' }).click(); await page.waitForTimeout(400);
await page.evaluate(() => window.agentCanvasVoice.call.hangUp('The connection dropped.'));
await page.waitForTimeout(900);
await shot('call-ended', '.chat-screen.is-agent');
await shot('agent-button-idle', '[data-testid="agent-orb"]');
await app.close();
