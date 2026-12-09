// The sidebar's Update control and popover, in the hidden demo app (AGENT_CANVAS_DEMO_UPDATE): what
// the update brings comes first; under it, what holds the update (the sessions still working on the
// app, their uncommitted files) or what a built update waits for, and the ways on.
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';

const launch = (mode: '1' | 'held'): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1', AGENT_CANVAS_DEMO_UPDATE: mode } as Record<string, string> });

const settled = (page: Page): Promise<void> => page.evaluate(async () => {
  const finite = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime as number));
  await Promise.allSettled(finite.map((a) => a.finished));
});

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

/** The popover with a margin of the canvas around it, at actual size. */
async function shot(page: Page, panel: Locator, name: string): Promise<void> {
  await settled(page);
  const box = (await panel.boundingBox())!;
  const control = (await page.getByTestId('update-app').boundingBox())!;
  const width = await page.evaluate(() => window.innerWidth);
  const x = Math.max(0, Math.min(box.x, control.x) - 16);
  const y = Math.max(0, Math.min(box.y, control.y) - 16);
  const bottom = Math.max(box.y + box.height, control.y + control.height);
  await page.screenshot({ path: `e2e/shots/${name}.png`, clip: { x, y, width: Math.min(box.x + box.width + 16, width) - x, height: bottom - y + 12 } });
}

test('update popover: the changelog first, then Update now; once built it says what it waits for', async () => {
  const app = await launch('1');
  try {
    const page = await app.firstWindow();
    const update = page.getByTestId('update-app');
    await expect(update).toHaveAccessibleName('Update available');
    await expect(update).toHaveAttribute('data-tone', 'ready');
    await expect(page.locator('.nav-accounts > .update-app + .up-pop + .subscription-stack .usage-ring:first-child')).toHaveCount(1);
    const toggle = page.getByRole('button', { name: 'Toggle Sessions sidebar' });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await update.focus();
    await update.press('Enter');
    const panel = page.getByTestId('update-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Update to 0.2.13');
    await expect(panel.locator('.up-from')).toHaveText('from 0.2.11');
    const log = panel.getByTestId('update-changelog');
    await expect(log.getByRole('heading', { level: 3 })).toHaveText(['Not released yet', '0.2.13', '0.2.12']);
    await expect(log.locator('li')).toHaveCount(5);
    await expect(log.locator('li[data-kind="fix"]')).toHaveText('Fix the activity log jumping when a session finishes');
    await expect(panel.getByTestId('update-hold')).toHaveCount(0);
    await shot(page, panel, 'update-popover-ready');

    // At the minimum window the popover still fits beside the sidebar's controls.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1100, 700));
    await settled(page);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1100);
    expect(box.y + box.height).toBeLessThanOrEqual(700);
    const profile = (await page.getByRole('button', { name: 'Profile and usage' }).boundingBox())!;
    expect(profile.x + profile.width).toBeLessThanOrEqual(1100);

    await panel.getByTestId('update-now').click();
    await expect(panel).toBeHidden();
    await expect(update).toHaveAccessibleName('Building update…');
    await expect(update).toBeDisabled();
    // Built: the control names how many it waits for, and the popover names them, under the changelog.
    await expect(update).toHaveAccessibleName('Update ready · waiting for 1');
    await update.click();
    await expect(panel.getByTestId('update-busy')).toContainText('Enable account deletion approvals on Hostly');
    await expect(panel.getByTestId('update-busy')).toContainText('working');
    await expect(panel.getByTestId('update-changelog')).toBeVisible();
    await shot(page, panel, 'update-popover-waiting');
    await panel.getByTestId('update-cancel').click();
    await expect(update).toHaveAccessibleName('Update available');
    await expect(update).toHaveAttribute('title', /Update cancelled\./);
    await update.click();
    await panel.getByTestId('update-now').click();
    await expect(update).toHaveAccessibleName('Update ready · waiting for 1');
    await update.click();
    await panel.getByTestId('update-install-now').click();
    await expect(update).toHaveAccessibleName('Installing…');
  } finally { await closeApp(app); }
});

test('update popover on hold: the sessions still working on the app, their files behind a disclosure, and a queue', async () => {
  const app = await launch('held');
  try {
    const page = await app.firstWindow();
    const update = page.getByTestId('update-app');
    await expect(update).toHaveAccessibleName('Update on hold');
    await expect(update).toHaveAttribute('data-tone', 'held');
    await update.click();
    const panel = page.getByTestId('update-panel');
    const hold = panel.getByTestId('update-hold');
    await expect(hold).toBeVisible();
    await expect(panel.getByTestId('update-changelog')).toBeVisible();
    await expect(hold.locator('.up-hold-title')).toHaveText(/^Waiting for \d sessions still working on the app$/);
    const rows = hold.getByTestId('update-sessions').locator('.up-row');
    await expect(rows.first()).toContainText(/working · \d+m/);
    await expect(hold).toContainText('editing ReconnectDialog.tsx');
    await expect(hold.locator('.up-files summary')).toHaveText('6 uncommitted files');
    await expect(hold.getByTestId('update-held')).toBeHidden();
    await expect(panel.getByTestId('update-queue')).toHaveText('Update when they finish');
    await expect(panel.getByTestId('update-anyway')).toHaveText('Install anyway');
    await shot(page, panel, 'update-popover-held');
    await hold.locator('.up-files summary').click();
    await expect(hold.getByTestId('update-held')).toBeVisible();
    await expect(hold.getByTestId('update-held').locator('li')).toHaveCount(6);
    await shot(page, panel, 'update-popover-held-files');

    // Queued: the control says so; the popover offers Cancel.
    await panel.getByTestId('update-queue').click();
    await expect(update).toHaveAccessibleName('Update queued');
    await expect(update).toHaveAttribute('data-tone', 'queued');
    await update.click();
    await expect(panel.locator('.up-queued')).toHaveText('Starts by itself once they finish.');
    await panel.getByTestId('update-unqueue').click();
    await expect(update).toHaveAccessibleName('Update on hold');

    // A session row opens that chat.
    await expect(panel).toBeVisible();
    const name = (await rows.first().locator('strong').textContent())!;
    await rows.first().click();
    await expect(panel).toBeHidden();
    await expect(page.locator('.chat-screen, .chat-panel').first()).toContainText(name);
  } finally { await closeApp(app); }
});

test('settings sidebar: the version at its foot, and Update opens the rail panel', async () => {
  const app = await launch('1');
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('update-app')).toHaveAccessibleName('Update available');
    await page.locator('.navrail').getByRole('button', { name: 'Profile and usage' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const foot = settings.getByTestId('settings-version');
    await expect(foot.locator('.pf-version-num')).toHaveText('v0.2.11');
    const nav = (await settings.locator('.pf-nav').boundingBox())!;
    const box = (await foot.boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(nav.y + nav.height - 40);
    await settled(page);
    await settings.screenshot({ path: 'e2e/shots/settings-version-update.png' });
    const button = foot.getByRole('button', { name: 'Update to v0.2.13' });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(settings).toHaveCount(0);
    const panel = page.getByTestId('update-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('update-app')).toBeFocused();
    await shot(page, panel, 'settings-version-panel');
  } finally {
    await closeApp(app);
  }
});
