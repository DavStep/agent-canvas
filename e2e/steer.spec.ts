// Messages for a busy session (server/agent/chatControl.ts), in the demo: the canvas agent queues a
// note for a working session; its card says "Queued from canvas agent · …", its chat lists the
// message above the composer, and the owner can take it back.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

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

test('a note queued for a busy session shows on its card and in its chat, and the owner can cancel it', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await expect(page.locator('article.card').first()).toBeVisible();

    await page.getByTestId('agent-orb').click();
    const box = page.getByLabel('Message the canvas agent');
    await expect(box).toBeVisible();
    await box.fill('Tell the reconnection session to rebase after its turn');
    await page.keyboard.press('Enter');
    await expect(page.locator('.chat-screen.is-agent')).toContainText('it goes out as soon as its current turn ends', { timeout: 20_000 });

    // The working card keeps its state and says what is queued.
    const card = page.locator('.card[data-card-id="demo-reconnect"]');
    const chip = card.locator('.link-wait.is-message');
    await expect(chip).toContainText('Queued from canvas agent · Rebase on main before you push');
    await expect(card).toHaveClass(/has-queued/);
    await expect(card).not.toHaveClass(/is-waiting/);

    // Its chat lists it above the composer, with a ×.
    await card.click();
    const queued = page.getByRole('region', { name: 'Queued messages' });
    await expect(queued).toBeVisible();
    await expect(queued.locator('li')).toHaveCount(1);
    await expect(queued).toContainText('Queued from canvas agent · Rebase on main');
    await expect(queued).toContainText('After this turn');
    await page.screenshot({ path: 'e2e/shots/steer-queued.png' });

    await queued.getByRole('button', { name: /Cancel the queued message/ }).click();
    await expect(queued).toHaveCount(0);
    await expect(chip).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
