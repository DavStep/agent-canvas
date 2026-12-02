import { pickDropdown } from './dropdown.ts';
// Scheduled messages in the demo app (docs/schedules.md): schedule a message from a card's menu
// with the picker, see the clock badge and its tooltip on the card, and manage it in Settings →
// Routines, where the three built-in routines start switched off.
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

test('schedules: the picker on a card, its clock badge, and Settings → Routines with the routines off', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await expect(page.locator('article.card').first()).toBeVisible();
    await settled(page);

    // Nothing is scheduled by default: no badge anywhere.
    await expect(page.locator('[data-schedule-badge]')).toHaveCount(0);

    // A card's menu: Schedule a message…
    const card = page.locator('.card[data-card-id="demo-mcp"]');
    await card.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Schedule a message…' }).click();
    const dialog = page.getByRole('dialog', { name: /Schedule a message to “Dashboard as MCP”/ });
    await expect(dialog).toBeVisible();
    const message = dialog.getByRole('textbox', { name: 'Message' });
    await expect(message).toBeFocused();
    await message.fill('Run the dashboard tests and report what fails');
    // The quick picks set the time, and the next run is said in plain words.
    await dialog.getByRole('button', { name: 'In 2 hours' }).click();
    await expect(dialog.locator('.sd-preview')).toContainText(/Once, today at \d\d:\d\d · next today at \d\d:\d\d · in 2h|Once, tomorrow at/);
    await dialog.getByRole('button', { name: 'Every weekday 09:00' }).click();
    await expect(dialog.locator('.sd-preview')).toContainText('Every weekday at 09:00 · next');
    await dialog.getByRole('button', { name: 'When the limit resets' }).click();
    await expect(dialog.locator('.sd-preview')).toContainText('When the usage limit resets');
    // A custom cron that fires too often is refused in words.
    await dialog.getByRole('radio', { name: 'Repeat' }).check({ force: true });
    await pickDropdown(dialog.getByRole('combobox', { name: 'Repeat' }), 'custom');
    await dialog.getByRole('textbox', { name: 'Cron' }).fill('* * * * *');
    await expect(dialog.locator('.sd-preview')).toContainText('at most every 5 minutes');
    await expect(dialog.getByRole('button', { name: 'Schedule' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Every weekday 09:00' }).click();
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/schedules-picker.png' });
    await dialog.getByRole('button', { name: 'Schedule' }).click();
    await expect(dialog).toBeHidden();

    // The clock badge on the card, with the rhythm and the next run in its tooltip.
    const badge = card.locator('[data-schedule-badge]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('title', /Run the dashboard tests and report what fails → “Dashboard as MCP”\nEvery weekday at 09:00 · Next (tomorrow|today|Monday|Tuesday|Wednesday|Thursday|Friday) at 09:00 · in /);
    await expect(badge).toHaveText(/^(\d\d:\d\d|Mon|Tue|Wed|Thu|Fri)$/);
    await settled(page);
    await card.screenshot({ path: 'e2e/shots/schedules-badge.png' });

    // Settings → Routines.
    await page.getByRole('button', { name: 'Profile and usage' }).click();
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Routines', exact: true }).click();
    const settings = page.locator('.pf-body[data-section="routines"]');
    for (const name of ['Resume cut-off chats when the limit resets', 'Nightly: release and install if main has unreleased commits', 'Morning: summary of what landed and what needs me']) {
      await expect(settings.getByRole('switch', { name })).not.toBeChecked();
    }
    // The demo has no checkout to release from: that one says so and cannot be switched on.
    await expect(settings.getByRole('switch', { name: /Nightly/ })).toBeDisabled();
    await expect(settings).toContainText('The demo has no checkout to release.');
    const row = settings.locator('.sch-row').filter({ hasText: 'Run the dashboard tests' });
    await expect(row).toContainText('To “Dashboard as MCP” · Every weekday at 09:00');
    await expect(row).toContainText(/Next .* at 09:00 · in /);
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/schedules-routines.png' });

    // Pause: the row and the badge say so.
    await row.getByRole('button', { name: 'Pause' }).click();
    await expect(row.locator('.sch-status')).toHaveText('Paused');
    await expect(badge).toHaveClass(/is-paused/);
    await row.getByRole('button', { name: 'Resume' }).click();
    await expect(row.locator('.sch-status')).toContainText('Next');

    // Run now: it goes through the queue to the chat, and the history shows the run with a link.
    await row.getByRole('button', { name: 'Run now' }).click();
    await row.getByRole('button', { name: /^History \(1\)$/ }).click();
    const run = row.locator('.sch-run').first();
    await expect(run).toContainText(/(Queued|Sent) · run now · (Queued for|Sent to) “Dashboard as MCP”/);
    await expect(run.getByRole('button', { name: 'Open chat' })).toBeVisible();
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/schedules-history.png' });

    // Edit: the picker opens on the schedule's own time.
    await row.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: /Edit “Run the dashboard tests/ });
    await expect(edit.getByRole('combobox', { name: 'Repeat' })).toHaveAttribute('value', 'weekday');
    await edit.getByRole('button', { name: 'Every night 02:00' }).click();
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toBeHidden();
    await expect(row).toContainText('Every night at 02:00');

    // Delete: gone from the list and from the card.
    await row.getByRole('button', { name: /^Delete/ }).click();
    await expect(settings.locator('.sch-row').filter({ hasText: 'Run the dashboard tests' })).toHaveCount(0);
    await expect(settings).toContainText('Nothing is scheduled.');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-schedule-badge]')).toHaveCount(0);

    // A routine switched on shows its own schedule; off again, it pauses.
    await page.getByRole('button', { name: 'Profile and usage' }).click();
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Routines', exact: true }).click();
    const morning = settings.getByRole('switch', { name: /Morning/ });
    await morning.click();
    await expect(morning).toBeChecked();
    await expect(settings.locator('[data-routine="morning-summary"] .sch-row')).toContainText('Every day at 08:00');
    await morning.click();
    await expect(morning).not.toBeChecked();
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
