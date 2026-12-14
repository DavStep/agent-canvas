import { showAllDemoCards } from './demoCards.ts';
// Workflows in the hidden demo (docs/workflows.md): Settings → Workflows lists the shipped ones and the
// project's own; running "Investigate and report" puts its steps on the canvas as linked cards that
// advance by themselves; a failing step blocks the step after it, says why, and offers Retry step,
// Skip step and Stop run. AGENT_CANVAS_DEMO_TURNS lets the demo's step sessions answer as real ones.
// Screenshots go to e2e/shots/workflows-*.png and, with VERIFY_DIR set, there too (dev-build evidence,
// not the installed app).
import { copyFile, mkdir } from 'node:fs/promises';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const launch = (): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1', AGENT_CANVAS_DEMO_TURNS: '1' } as Record<string, string> });

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

const settled = (page: Page): Promise<void> => page.evaluate(async () => {
  const finite = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime as number));
  await Promise.allSettled(finite.map((a) => a.finished));
});

async function shot(page: Page, name: string): Promise<void> {
  await settled(page);
  const path = `e2e/shots/workflows-${name}.png`;
  await page.screenshot({ path });
  const dir = process.env.VERIFY_DIR;
  if (dir) { await mkdir(dir, { recursive: true }); await copyFile(path, `${dir}/workflows-${name}.png`); }
}

const FOLDER = '/Users/demo/Documents/garden-sim';

async function openWorkflows(page: Page) {
  await page.locator('.navrail').getByRole('button', { name: 'Profile and usage' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Workflows', exact: true }).click();
  const wf = settings.getByRole('region', { name: 'Workflows' }).first();
  await expect(wf.getByRole('combobox', { name: 'Project' })).toHaveAttribute('value', FOLDER);
  return { settings, wf };
}

async function runFrom(page: Page, id: string, task: string) {
  const { settings, wf } = await openWorkflows(page);
  const row = wf.locator(`[data-workflow="${id}"]`);
  await row.locator('.kb-row-btn').click();
  const form = row.locator('form.wf-run');
  await form.locator('textarea').fill(task);
  await form.getByRole('button', { name: 'Run' }).click();
  await expect(wf.getByRole('status')).toContainText('linked cards on the canvas');
  return { settings, wf };
}

test('workflows: the shipped list, a run whose linked cards advance, and a failing step that blocks with Retry, Skip and Stop', async () => {
  test.setTimeout(180_000);
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.reload();
    await showAllDemoCards(page);

    // Settings → Workflows: the two shipped with the app and the project's own Ship a UI change.
    const { settings, wf } = await openWorkflows(page);
    for (const id of ['fix-a-bug', 'investigate-and-report', 'ship-a-ui-change']) await expect(wf.locator(`[data-workflow="${id}"]`)).toBeVisible();
    await expect(wf.locator('[data-workflow="investigate-and-report"] .kb-meta')).toHaveText('Read the code + Read the history → Write the report');
    await expect(wf.locator('[data-workflow="ship-a-ui-change"] .kb-meta')).toHaveText('Implement → Tests and typecheck → Review → Merge and release → Install from main → Verify in the installed app');
    await shot(page, 'settings-list');

    // Editing a step: the draft is checked as it is typed, and Turbo is not on offer.
    const fix = wf.locator('[data-workflow="fix-a-bug"]');
    await fix.locator('.kb-row-btn').click();
    await fix.getByRole('button', { name: 'Edit' }).click();
    const editor = wf.locator('form.wf-editor');
    const prompt = editor.getByRole('textbox', { name: 'Fix prompt' });
    const before = await prompt.inputValue();
    await prompt.fill(`${before}\nThen run npm run update-app -- --allow-pending`);
    await expect(editor.locator('.wf-problems')).toContainText('--allow-pending');
    await expect(editor.getByRole('button', { name: 'Save' })).toBeDisabled();
    await shot(page, 'editor-refused');
    await prompt.fill(before);
    await expect(editor.locator('.wf-problems')).toHaveCount(0);
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await settings.press('Escape');

    // Run "Investigate and report": three linked cards, the two readers side by side, then the report.
    await runFrom(page, 'investigate-and-report', 'Why does the garden take long to load?');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
    const rows = page.locator('[data-testid="card-workflow"]');
    await expect(rows).toHaveCount(3, { timeout: 20_000 });
    await shot(page, 'run-started');
    // Each step finishes by itself (the demo's step turns answer "Step result: done"); the report follows.
    const report = page.locator('[data-testid="card-workflow"][data-step="report"]');
    await expect(report).toHaveAttribute('data-state', /working|done/, { timeout: 60_000 });
    await expect(page.locator('[data-testid="card-workflow"][data-step="code"]')).toHaveAttribute('data-state', 'done');
    await expect(page.locator('[data-testid="card-workflow"][data-step="history"]')).toHaveAttribute('data-state', 'done');
    await expect(report).toHaveAttribute('data-state', 'done', { timeout: 60_000 });
    await expect(report.locator('.wf-step')).toHaveText('Step 3 of 3');
    await shot(page, 'run-done');

    // Fix a bug, whose first step fails: the next step is blocked and says why; Retry step, Skip step, Stop run.
    await runFrom(page, 'fix-a-bug', 'The seed packet count resets [demo fail: Reproduce]');
    await page.keyboard.press('Escape');
    const repro = page.locator('[data-testid="card-workflow"][data-step="reproduce"]');
    await expect(repro).toHaveAttribute('data-state', 'failed', { timeout: 60_000 });
    await expect(repro.locator('.wf-why')).toContainText('Failed');
    await expect(repro.getByRole('button')).toHaveText(['Retry step', 'Skip step', 'Stop run']);
    const fixRow = page.locator('[data-testid="card-workflow"][data-step="fix"]');
    await expect(fixRow).toHaveAttribute('data-state', 'blocked');
    await shot(page, 'step-failed');

    // Retry step: the step runs again (a retry is not failed by the demo) and the run goes on.
    await repro.getByRole('button', { name: 'Retry step: Reproduce' }).click();
    await expect(repro).toHaveAttribute('data-state', 'done', { timeout: 60_000 });
    await expect(fixRow).toHaveAttribute('data-state', /starting|working|done/, { timeout: 60_000 });
    await expect(fixRow).toHaveAttribute('data-state', 'done', { timeout: 60_000 });
    // Review asks for the owner's look once done; Stop run ends it.
    const review = page.locator('[data-testid="card-workflow"][data-step="review"]');
    await expect(review).toHaveAttribute('data-state', /working|review|done/, { timeout: 60_000 });
    await shot(page, 'retried');

    // A third run, stopped from Settings: its pending steps end and the run says Stopped.
    const { wf: wf2 } = await runFrom(page, 'fix-a-bug', 'The watering can tilts [demo fail: Reproduce]');
    const runRow = wf2.locator('.wf-run-row').filter({ hasText: 'The watering can tilts' });
    await expect(runRow.locator('[data-step="reproduce"]').getByRole('button', { name: 'Skip step: Reproduce' })).toBeVisible({ timeout: 60_000 });
    await shot(page, 'settings-runs');
    await expect(runRow.getByRole('button', { name: /^Stop run/ })).toHaveCount(1);
    await runRow.getByRole('button', { name: /^Stop run/ }).click();
    await expect(runRow.locator('.wf-state').first()).toContainText(/Stopped/i, { timeout: 20_000 });
    await shot(page, 'stopped');

    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
