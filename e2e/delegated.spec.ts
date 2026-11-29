// The canvas agent's turn that hands work to other sessions ends "Delegated", with a chip per
// session that opens its chat; one that answers from what it knows stays "Answered". And a long
// panel title gives way to the header's buttons at the narrowest panel (web/src/chat/chat.css).
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const launch = (): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } as Record<string, string> });

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

/** The panel's title against its buttons: where each ends, and whether the title is cut. */
const header = (page: Page) => page.evaluate(() => {
  const bar = document.querySelector('.chat-screen .cs-bar')!;
  const h1 = bar.querySelector<HTMLElement>('.cs-heading h1')!;
  const text = bar.querySelector<HTMLElement>('.cs-heading .cs-title-text') ?? h1;
  const title = h1.getBoundingClientRect();
  const controls = bar.querySelector('.cs-window')!.getBoundingClientRect();
  return { clearOfButtons: title.right <= controls.left || title.top >= controls.bottom, cut: text.scrollWidth > text.clientWidth, tooltip: h1.title, shown: text.textContent };
});

test('delegated: the agent\'s handoff ends "Delegated" with chips to its sessions; a long title gives way to the buttons', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await expect(page.locator('article.card')).toHaveCount(11);
    // The narrowest panel.
    await page.evaluate(() => localStorage.setItem('agent-canvas:panel-width', '380'));
    await page.reload();
    await expect(page.locator('article.card')).toHaveCount(11);

    await page.getByTestId('agent-orb').click();
    const field = page.locator('.cp-field');
    await field.fill('Please send this to the Hostly session: the account deletion approvals should ask twice before deleting anything');
    await field.press('Enter');
    const panel = page.locator('.chat-screen');
    const divider = panel.locator('.t-done.is-delegated');
    await expect(divider).toContainText('Delegated');
    await expect(panel.locator('.t-done')).not.toContainText('Answered');
    const live = panel.locator('button.t-handoff');
    await expect(live).toHaveText('Enable account deletion approvals on Hostly');
    // The orchestrator's chat the demo never starts: named, not pressable.
    await expect(panel.locator('span.t-handoff.is-gone')).toHaveText('Project orchestrator');
    await expect.poll(() => divider.evaluate((d) => getComputedStyle(d).color)).not.toBe(await panel.locator('.cs-heading h1').evaluate((h) => getComputedStyle(h).color));

    // The agent panel's long title: cut with an ellipsis before the buttons, whole in its tooltip.
    const agentBar = await header(page);
    expect(agentBar.clearOfButtons).toBe(true);
    expect(agentBar.cut).toBe(true);
    expect(agentBar.tooltip).toBe(agentBar.shown);
    expect(agentBar.tooltip).toMatch(/^Send this to the hostly session/);
    await panel.locator('.cs-bar').screenshot({ path: 'e2e/shots/delegated-agent-header-380.png' });
    await panel.screenshot({ path: 'e2e/shots/delegated-agent-panel.png' });

    // A chip opens that session's chat; its own header holds at this width too.
    await live.click();
    await expect(page.locator('.log-flight')).toBeAttached();
    await expect(page.locator('.chat-screen .cs-heading h1')).toHaveText('Enable account deletion approvals on Hostly');
    const sessionBar = await header(page);
    expect(sessionBar.clearOfButtons).toBe(true);
    expect(sessionBar.tooltip).toBe('Enable account deletion approvals on Hostly');
    await page.locator('.chat-screen .cs-bar').screenshot({ path: 'e2e/shots/delegated-session-header-380.png' });
  } finally {
    await closeApp(app);
  }
});
