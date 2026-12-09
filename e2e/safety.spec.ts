import { pickDropdown, expectChoices } from './dropdown.ts';
// The same native Permissions picker drives session creation and live changes.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const launch = (): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } as Record<string, string> });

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

test('safety: one permissions picker in New session and chat, Full access explained once', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await expect(page.locator('article.card').first()).toBeVisible();
    await settled(page);

    // Nobody touched the control: every existing session is on Auto, and Auto is quiet on the card.
    await expect(page.locator('[data-safety-badge]')).toHaveCount(0);

    // ── New session: the picker ────────────────────────────────────────────────────────────
    await page.locator('.navrail').getByRole('button', { name: /New session/ }).click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: 'Claude' }).click();
    const permissions = dialog.getByRole('combobox', { name: 'Permissions' });
    await expect(dialog.getByTestId('safety-picker')).toHaveCount(0);
    await expect(permissions).toHaveAttribute('value', 'auto');
    await dialog.getByRole('radio', { name: 'Codex' }).click();
    await expectChoices(permissions, ['Strict', 'Read only', 'Auto', 'Full access']);
    await pickDropdown(permissions, 'full-access');
    const explanation = page.getByRole('dialog', { name: 'Allow full access?' });
    await expect(explanation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(explanation).toHaveCount(0);
    await expect(permissions).toHaveAttribute('value', 'auto');
    await pickDropdown(permissions, 'strict');
    await dialog.getByLabel('First message').fill('Audit the seed data loader');
    await settled(page);
    if (process.env.AGENT_CANVAS_E2E_SHOTS) {
      await dialog.screenshot({ path: `${process.env.AGENT_CANVAS_E2E_SHOTS}/permissions-new-session.png` });
    }
    await dialog.getByRole('button', { name: 'Start' }).click();
    await expect(dialog).toHaveCount(0);

    const screen = page.locator('.chat-screen');
    const menu = screen.getByRole('combobox', { name: 'Permissions' });
    await expect(menu).toHaveAttribute('value', 'strict');
    await expect(screen.getByTestId('chat-safety')).toHaveCount(0);
    const badge = page.locator('[data-safety-badge]');
    await expect(badge).toHaveText('Strict');
    await pickDropdown(menu, 'read-only');
    await expect(menu).toHaveAttribute('value', 'read-only');
    await expect(badge).toHaveCount(0);
    await pickDropdown(menu, 'full-access');
    await explanation.getByRole('button', { name: 'Allow full access' }).click();
    await expect(badge).toHaveText('Full access');
    await expect(menu).toHaveAttribute('value', 'full-access');
    if (process.env.AGENT_CANVAS_E2E_SHOTS) {
      await screen.locator('.composer').screenshot({ path: `${process.env.AGENT_CANVAS_E2E_SHOTS}/permissions-chat.png` });
    }
    await pickDropdown(menu, 'auto');
    await expect(badge).toHaveCount(0);
    await pickDropdown(menu, 'full-access');
    await expect(explanation).toHaveCount(0);
    await expect(badge).toHaveText('Full access');

    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
