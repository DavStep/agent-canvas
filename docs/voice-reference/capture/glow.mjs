// Captures the composer's light at scripted microphone levels, and the chats' composer, for the
// side-by-side with the reference video's frames (pair.mjs).
// node glow.mjs <checkout> <outdir> [--installed]
import { _electron as electron } from 'playwright';
import fs from 'node:fs';
const [root, OUT] = process.argv.slice(2);
const installed = process.argv.includes('--installed');
fs.mkdirSync(OUT, { recursive: true });
const app = await electron.launch(installed
  ? { executablePath: '/Applications/Agent canvas.app/Contents/MacOS/Agent canvas', args: ['--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } }
  : { cwd: root, args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 900); });
await page.reload();
await page.locator('article.card').first().waitFor();
await page.waitForTimeout(1000);
const shot = (name, loc) => (loc ? page.locator(loc).first() : page).screenshot({ path: `${OUT}/${name}.png`, animations: 'allow' });
console.log('version', await app.evaluate(({ app }) => app.getVersion()));

await shot('globe-button', '[data-testid="agent-orb"]');
await page.locator('[data-testid="agent-orb"]').hover(); await page.waitForTimeout(400);
await shot('globe-button-hover', '[data-testid="agent-orb"]');
await page.screenshot({ path: `${OUT}/canvas-corner.png`, clip: { x: 0, y: 900 - 120, width: 220, height: 120 } });
await page.mouse.move(700, 400);

// A session's chat.
await page.locator('article.card').first().click();
await page.locator('.chat-screen:not(.is-agent) .composer').first().waitFor({ timeout: 10000 }).catch(() => console.log('no session chat'));
await page.waitForTimeout(800);
await page.locator('.chat-screen .cp-field').first().blur().catch(() => {});
await shot('session-composer', '.chat-screen .composer');
await shot('session-chat', '.chat-screen');
await page.keyboard.press('Escape'); await page.waitForTimeout(600);

// The canvas agent.
await page.getByTestId('agent-orb').click();
await page.locator('.chat-screen.is-agent .composer').first().waitFor();
await page.mouse.move(5, 5);
await page.locator('.chat-screen.is-agent .cp-field').blur();
await page.waitForTimeout(500);
await shot('agent-composer', '.chat-screen.is-agent .composer');
await shot('agent-panel', '.chat-screen.is-agent');

// A call at scripted levels.
await page.evaluate(() => void window.agentCanvasVoice.preview());
await page.locator('[data-testid="call-layer"]').waitFor();
for (let i = 0; i < 200 && !/Speaking|Listening/.test(await page.getByTestId('call-status').textContent()); i++) await page.waitForTimeout(50);
for (const [name, level] of [['silent', 0], ['quiet', 0.25], ['mid', 0.5], ['loud', 1]]) {
  await page.evaluate((l) => window.agentCanvasVoice.micLevel(l), level);
  await page.waitForTimeout(700);
  await shot(`call-composer-${name}`, '.call-composer');
}
await shot('call-loud', '.chat-screen.is-agent');
await page.evaluate(() => window.agentCanvasVoice.micLevel(null));
await page.evaluate(() => window.agentCanvasVoice.call.hangUp(null));
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
