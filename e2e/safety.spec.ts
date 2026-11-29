// Safety levels in the demo app (shared/safety.ts): the picker in New session, the badge on the
// card and in the chat header, Turbo's one-time explanation, and an existing session staying on Auto.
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

test('safety: the picker in New session, the badge on the card and in the chat header, Turbo explained once', async () => {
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
    const picker = dialog.getByTestId('safety-picker');
    const level = (name: string) => picker.getByRole('radio', { name });
    await expect(picker.getByRole('radio')).toHaveText(['Strict', 'Auto', 'Turbo']);
    await expect(level('Auto')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Permissions')).toHaveValue('auto');
    await expect(picker.getByTestId('safety-summary')).toContainText('Claude decides when to ask');

    // Turbo is explained before it is turned on; Cancel leaves the session in Auto.
    await level('Turbo').click();
    const explanation = page.getByTestId('turbo-explanation');
    await expect(explanation).toBeVisible();
    await expect(explanation).toContainText('Turn on Turbo for this session?');
    await expect(explanation).toContainText('The sandbox: commands run with your full access to this Mac and the network.');
    await expect(explanation).toContainText('sessions an agent starts never get Turbo');
    await expect(explanation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/safety-turbo-explanation.png' });
    await explanation.getByRole('button', { name: 'Cancel' }).click();
    await expect(explanation).toHaveCount(0);
    await expect(level('Auto')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Permissions')).toHaveValue('auto');

    // Strict: the mode follows, and the picker says what Strict really does with this provider.
    await level('Strict').click();
    await expect(level('Strict')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Permissions')).toHaveValue('default');
    await expect(picker.getByTestId('safety-summary')).toHaveText('Claude asks before anything that changes something, and its commands run in a sandbox with no network.');
    await picker.locator('summary').click();
    await expect(picker).toContainText('Not enforced: MCP servers and hooks run outside the sandbox.');
    await expect(picker).toContainText('Claude Code’s own sandbox (Seatbelt)');
    // Another provider: its own truth, and the level stays.
    await dialog.getByRole('radio', { name: 'Codex' }).click();
    await expect(level('Strict')).toHaveAttribute('aria-checked', 'true');
    await expect(picker).toContainText('Approval policy untrusted with Codex’s own sandbox (Seatbelt)');
    await dialog.getByRole('radio', { name: 'Claude' }).click();
    await expect(dialog.getByLabel('Permissions')).toHaveValue('default');
    // A freer mode picked in the Permissions menu leaves Strict; Strict again puts Ask back.
    await dialog.getByLabel('Permissions').selectOption('acceptEdits');
    await expect(level('Auto')).toHaveAttribute('aria-checked', 'true');
    await level('Strict').click();
    await expect(dialog.getByLabel('Permissions')).toHaveValue('default');
    await dialog.getByLabel('First message').fill('Audit the seed data loader');
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/safety-new-session-strict.png' });
    await dialog.getByRole('button', { name: 'Start' }).click();
    await expect(dialog).toHaveCount(0);

    // ── The chat header and the card ───────────────────────────────────────────────────────
    const screen = page.locator('.chat-screen');
    await expect(screen.locator('.cs-heading h1')).toHaveText('Audit the seed data loader');
    const chip = screen.getByTestId('chat-safety');
    await expect(chip).toHaveText('Strict');
    await expect(chip).toHaveAttribute('data-safety', 'strict');
    await expect(screen.getByLabel('Permissions')).toHaveValue('default');
    const card = page.locator('article.card', { hasText: 'Audit the seed data loader' });
    const badge = card.locator('[data-safety-badge]');
    await expect(badge).toHaveText('Strict');
    await expect(badge).toHaveAttribute('title', /^Strict · Claude asks before anything that changes something/);
    await expect(page.locator('[data-safety-badge]')).toHaveCount(1);
    await settled(page);
    await card.screenshot({ path: 'e2e/shots/safety-card-strict.png' });

    // The header's menu: the three levels, and what this one enforces.
    await chip.click();
    const menu = page.locator('.sf-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitemradio')).toHaveCount(3);
    await expect(menu.getByRole('menuitemradio', { name: /Strict/ })).toHaveAttribute('aria-checked', 'true');
    await expect(menu.getByTestId('safety-truth')).toContainText('Commands have no network.');
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/safety-chat-menu.png' });

    // Turbo from the menu: explained (it was cancelled before, so it is shown again), then on.
    await menu.getByRole('menuitemradio', { name: /Turbo/ }).click();
    await expect(explanation).toBeVisible();
    await expect(chip).toHaveText('Strict');
    await explanation.getByRole('button', { name: 'Turn on Turbo' }).click();
    await expect(explanation).toHaveCount(0);
    await expect(chip).toHaveText('Turbo');
    await expect(screen.getByLabel('Permissions')).toHaveValue('bypassPermissions');
    await expect(badge).toHaveText('Turbo');
    await settled(page);
    await card.screenshot({ path: 'e2e/shots/safety-card-turbo.png' });
    await page.screenshot({ path: 'e2e/shots/safety-chat-turbo.png' });

    // Lowering is one click, with no dialog; Auto is quiet again on the card.
    await chip.click();
    await menu.getByRole('menuitemradio', { name: /Auto/ }).click();
    await expect(chip).toHaveAttribute('data-safety', 'auto');
    await expect(chip).toHaveText('');
    await expect(screen.getByLabel('Permissions')).toHaveValue('auto');
    await expect(page.locator('[data-safety-badge]')).toHaveCount(0);

    // Bypass in the composer's mode menu is Turbo: the level follows (explained once already).
    await screen.getByLabel('Permissions').selectOption('bypassPermissions');
    await expect(explanation).toHaveCount(0);
    await expect(chip).toHaveText('Turbo');
    await expect(badge).toHaveText('Turbo');
    await screen.getByLabel('Permissions').selectOption('plan');
    await expect(chip).toHaveAttribute('data-safety', 'auto');
    await expect(page.locator('[data-safety-badge]')).toHaveCount(0);

    // ── An existing session: still on Auto, with the control there to change it ──────────────
    await page.locator('.card[data-card-id="demo-mcp"]').click();
    await expect(screen.locator('.cs-heading h1')).toHaveText('Dashboard as MCP');
    await expect(chip).toHaveAttribute('data-safety', 'auto');
    await expect(chip).toHaveAttribute('aria-label', 'Safety: Auto');
    await expect(page.locator('.card[data-card-id="demo-mcp"] [data-safety-badge]')).toHaveCount(0);

    // ── The explanation is one-time: confirmed once, New session turns Turbo on directly ─────
    await page.locator('.navrail').getByRole('button', { name: /New session/ }).click();
    await expect(dialog).toBeVisible();
    await expect(level('Auto')).toHaveAttribute('aria-checked', 'true');
    await level('Turbo').click();
    await expect(explanation).toHaveCount(0);
    await expect(level('Turbo')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Permissions')).toHaveValue('bypassPermissions');
    await expect(picker.getByTestId('safety-summary')).toHaveText('Claude never asks, and nothing is sandboxed.');
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/safety-new-session-turbo.png' });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
