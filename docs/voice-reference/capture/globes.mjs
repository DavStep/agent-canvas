// Every place the canvas agent's globe shows, for before/after comparisons of its look:
// node globes.mjs <checkout> <outdir> [--installed] [--still]
//   globe-button, briefing-globe, agent-start (the agent panel's empty state), call-docked (the call
//   in the agent panel), call-button (the globe button during a call), call-full; --still: reduced motion.
import { _electron as electron } from 'playwright';
import fs from 'node:fs';
const [root, OUT] = process.argv.slice(2);
const installed = process.argv.includes('--installed');
const still = process.argv.includes('--still');
fs.mkdirSync(OUT, { recursive: true });
const env = { ...process.env, AGENT_CANVAS_HIDDEN: '1' };
const app = await electron.launch(installed
  ? { executablePath: '/Applications/Agent canvas.app/Contents/MacOS/Agent canvas', args: ['--demo'], env }
  : { cwd: root, args: ['dist-electron/main.js', '--demo'], env });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 900); });
if (still) await page.emulateMedia({ reducedMotion: 'reduce' });
await page.reload();
await page.locator('article.card').first().waitFor();
await page.waitForTimeout(1500);
console.log('version', await app.evaluate(({ app }) => app.getVersion()));
const shot = (name, sel) => page.locator(sel).first().screenshot({ path: `${OUT}/${name}.png`, animations: 'allow' });
/** The element and the room around it (a ringed globe reaches past its box). */
const around = async (name, sel, grow = 2) => {
  const b = await page.locator(sel).first().boundingBox();
  const w = b.width * grow, h = b.height * grow;
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: Math.max(0, b.x + b.width / 2 - w / 2), y: Math.max(0, b.y + b.height / 2 - h / 2), width: w, height: h } });
};
await around('globe-button', '[data-testid="agent-orb"]');
await around('briefing-globe', '.orb', 2.4);
await page.getByTestId('agent-orb').click();
await page.locator('.chat-screen.is-agent').waitFor();
await page.waitForTimeout(900);
await shot('agent-start', '.chat-screen.is-agent');
await page.getByTestId('composer-mic').click();
await page.locator('.call-layer .call-status.is-listening').waitFor({ timeout: 20000 }).catch(() => {});
await page.waitForTimeout(1200);
await shot('call-docked', '.call-mid');
await shot('call-panel', '.chat-screen.is-agent');
await around('call-button', '[data-testid="agent-orb"]');
await page.getByRole('button', { name: 'Full screen call' }).click();
await page.waitForTimeout(900);
await shot('call-full', '.call-mid');
await page.screenshot({ path: `${OUT}/call-full-window.png` });
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
