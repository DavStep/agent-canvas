// Captures the bottom-left globe and the panel headers (canvas agent, a session) for side-by-sides
// with the reference video's frame. node panels.mjs <checkout> <outdir> [--installed]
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
await page.waitForTimeout(1200);
const shot = (name, loc) => (loc ? page.locator(loc).first() : page).screenshot({ path: `${OUT}/${name}.png`, animations: 'allow' });
console.log('version', await app.evaluate(({ app }) => app.getVersion()));
const ws = await page.locator('.workspace').boundingBox();
await page.screenshot({ path: `${OUT}/globe-corner.png`, clip: { x: ws.x, y: ws.y + ws.height - 160, width: 260, height: 160 } });
await shot('globe-button', '[data-testid="agent-orb"]');
await page.locator('[data-testid="agent-orb"]').hover(); await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/globe-corner-hover.png`, clip: { x: ws.x, y: ws.y + ws.height - 160, width: 260, height: 160 } });
await page.mouse.move(700, 300);
await shot('canvas');

await page.locator('article.card').first().click();
await page.locator('.chat-screen.is-panel').first().waitFor();
await page.waitForTimeout(900);
await shot('session-header', '.chat-screen.is-panel .cs-bar');
await shot('session-panel', '.chat-screen.is-panel');
const more = page.locator('.chat-screen.is-panel .cs-window button[aria-label="More"]').first();
if (await more.count()) { await more.click(); await page.waitForTimeout(400); await shot('session-more-menu'); await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
await page.keyboard.press('Escape'); await page.waitForTimeout(500);
if (await page.locator('.chat-screen.is-panel').count()) { await page.getByRole('button', { name: 'Close chat' }).first().click().catch(() => {}); await page.waitForTimeout(500); }

await page.getByTestId('agent-orb').click();
await page.locator('.chat-screen.is-agent').first().waitFor();
await page.waitForTimeout(900);
await shot('agent-header', '.chat-screen.is-agent .cs-bar');
await shot('agent-panel', '.chat-screen.is-agent');
const menu = page.getByRole('button', { name: /conversations|threads/i }).first();
if (await menu.count()) { await menu.click(); await page.waitForTimeout(400); await shot('agent-threads-menu'); await page.keyboard.press('Escape'); }
// The panel at its narrowest still keeps the title and the four icons on one row.
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1100, 760); });
await page.waitForTimeout(700);
await shot('agent-header-1100', '.chat-screen.is-agent .cs-bar');
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
