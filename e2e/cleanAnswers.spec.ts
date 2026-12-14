import { showAllDemoCards } from './demoCards.ts';
// Clean answers and communication rules (Settings → Agents), in the built demo app. Screenshots go
// to e2e/shots/ and, as dev-build evidence, to /tmp/verify-clean-answers/dev/.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFile, mkdir } from 'node:fs/promises';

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

const EVIDENCE = '/tmp/verify-clean-answers/dev';
async function shot(page: Page, selector: string, name: string): Promise<void> {
  await settled(page);
  const file = `e2e/shots/${name}.png`;
  await page.locator(selector).screenshot({ path: file, scale: 'css' });
  await mkdir(EVIDENCE, { recursive: true });
  await copyFile(file, `${EVIDENCE}/${name}.png`);
}

/** A long finished Claude turn in the demo's idle "Preview improvement suggestions" chat. */
async function pushClaudeTurn(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents;
    const ch = 'canvas:chat:demo-preview';
    const end = Date.now() - 60_000;
    const start = end - 252_000;
    const send = (item: Record<string, unknown>) => contents.send(ch, { op: 'upsert', item });
    send({ kind: 'user', id: 'ca-u1', at: start, text: 'Release the white logo fix.', images: [] });
    send({ kind: 'assistant', id: 'ca-a1', at: start + 10_000, text: 'The glow branch already contains my crisp top-bar code verbatim, so it looks like that session merged my branch in. Confirming:', streaming: false });
    send({ kind: 'tool', id: 'ca-t1', at: start + 11_000, tool: 'command', name: 'Bash', target: 'for c in 68f7b7c 23ab7d7; do git merge-base --is-ancestor $c main; done', status: 'done', output: '', exitCode: 0, diffs: [] });
    send({ kind: 'assistant', id: 'ca-a2', at: start + 40_000, text: "Yes. I'll merge main's new commit into my branch, re-test, then fast-forward main:", streaming: false });
    send({ kind: 'tool', id: 'ca-t2', at: start + 41_000, tool: 'command', name: 'Bash', target: 'git merge main', status: 'done', output: '', exitCode: 0, diffs: [] });
    send({ kind: 'tool', id: 'ca-t3', at: start + 90_000, tool: 'command', name: 'Bash', target: 'npm test', status: 'done', output: '1783 passed', exitCode: 0, diffs: [] });
    send({ kind: 'assistant', id: 'ca-a3', at: start + 120_000, text: 'Checking the reflog to see exactly what happened before I touch anything:', streaming: false });
    send({ kind: 'tool', id: 'ca-t4', at: start + 121_000, tool: 'command', name: 'Bash', target: 'git reflog -5 main', status: 'done', output: '', exitCode: 0, diffs: [] });
    send({ kind: 'assistant', id: 'ca-final', at: end, text: 'Released **0.2.28** (`a1b2c3d`). Main has the white-logo fix on top of the glow commit; tests pass (1783).', streaming: false });
  });
}

test('clean answers: a finished turn folds into a Process row above its answer, opens on demand and stays open, and Settings turns it off; the rules editor saves and resets', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.reload();
    await showAllDemoCards(page);

    // Claude: the long finished turn shows only its answer, under one Process row.
    await page.locator('[data-card-id="demo-preview"]').click();
    const thread = page.locator('.thread');
    await expect(thread).toBeVisible();
    await pushClaudeTurn(app);
    const toggle = thread.getByRole('button', { name: 'Process · 7 steps · 4m 12s' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(thread.getByText('Released 0.2.28', { exact: false })).toBeVisible();
    await expect(thread.getByText('Confirming:', { exact: false })).toHaveCount(0);
    await expect(thread.getByText('git reflog -5 main')).toHaveCount(0);
    // The answer sits right under the Process row.
    const process = thread.locator('.t-process[data-turn="ca-u1"]');
    const answer = thread.locator('.t-reply', { hasText: 'Released 0.2.28' });
    expect((await answer.boundingBox())!.y).toBeGreaterThan((await process.boundingBox())!.y);
    await shot(page, '.chat-screen', 'claude-turn-collapsed');

    // Open: the full process, exactly as before (narration and the command rows, grouped).
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(thread.getByText('Confirming:', { exact: false })).toBeVisible();
    await expect(thread.locator('.t-process-body')).toHaveCount(1);
    await settled(page);
    await shot(page, '.chat-screen', 'claude-turn-expanded');

    // Remembered per turn: after a reload the same turn comes back open.
    await page.reload();
    await page.locator('[data-card-id="demo-preview"]').click();
    await expect(page.locator('.thread')).toBeVisible();
    await pushClaudeTurn(app);
    await expect(page.locator('.thread').getByRole('button', { name: 'Process · 7 steps · 4m 12s' })).toHaveAttribute('aria-expanded', 'true');
    await page.locator('.thread').getByRole('button', { name: 'Process · 7 steps · 4m 12s' }).click();
    await expect(page.locator('.thread').getByText('Confirming:', { exact: false })).toHaveCount(0);

    // Codex: commentary folds, the final answer stays; a turn that ended on tools says what it did.
    await page.locator('[data-card-id="demo-codex"]').click();
    const codex = page.locator('.thread');
    await expect(codex).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents;
      const send = (item: Record<string, unknown>) => contents.send('canvas:chat:demo-codex', { op: 'upsert', item });
      const at = Date.now() - 200_000;
      send({ kind: 'user', id: 'cx-u1', at, text: 'Why do credits drift?', images: [] });
      send({ kind: 'assistant', id: 'cx-c1', at: at + 3_000, text: 'Looking at the usage records first.', streaming: false, commentary: true });
      send({ kind: 'tool', id: 'cx-t1', at: at + 4_000, tool: 'read', name: 'Read', target: 'server/usage/store.ts', status: 'done', output: '', exitCode: null, diffs: [] });
      send({ kind: 'tool', id: 'cx-t2', at: at + 5_000, tool: 'command', name: 'shell', target: 'npm test -- usage', status: 'done', output: 'ok', exitCode: 0, diffs: [] });
      send({ kind: 'assistant', id: 'cx-final', at: at + 75_000, text: 'Credits drift because cached input is billed at the full rate in `usageCost`. Fixing it needs the cache price per model.', streaming: false });
      send({ kind: 'user', id: 'cx-u2', at: at + 90_000, text: 'Run the checks.', images: [] });
      send({ kind: 'tool', id: 'cx-t3', at: at + 92_000, tool: 'command', name: 'shell', target: 'npm run typecheck', status: 'done', output: '', exitCode: 0, diffs: [] });
      send({ kind: 'tool', id: 'cx-t4', at: at + 95_000, tool: 'command', name: 'shell', target: 'npm test', status: 'done', output: '', exitCode: 0, diffs: [] });
    });
    await expect(codex.getByRole('button', { name: 'Process · 3 steps · 1m 15s' })).toHaveAttribute('aria-expanded', 'false');
    await expect(codex.getByText('Looking at the usage records first.')).toHaveCount(0);
    await expect(codex.getByText('Credits drift because', { exact: false })).toBeVisible();
    await expect(codex.locator('.t-process-summary')).toHaveText('Ran 2 commands');
    await shot(page, '.chat-screen', 'codex-turn-collapsed');
    await codex.getByRole('button', { name: 'Process · 3 steps · 1m 15s' }).click();
    await expect(codex.getByText('Looking at the usage records first.')).toBeVisible();
    await shot(page, '.chat-screen', 'codex-turn-expanded');

    // Settings → Agents: the Chats switch and the rules editor.
    await page.locator('.navrail').getByRole('button', { name: 'Profile and usage' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Agents' }).click();
    const clean = settings.getByRole('switch', { name: 'Show only final answers after a turn (process collapsed)' });
    await expect(clean).toHaveAttribute('aria-checked', 'true');
    const rulesOn = settings.getByRole('switch', { name: 'Ask agents to follow these rules' });
    await expect(rulesOn).toHaveAttribute('aria-checked', 'true');
    const text = settings.getByRole('textbox', { name: 'Rules' });
    await expect(text).toHaveValue(/^Answer directly using natural, concise language\.\n- Maximize information density/);
    await expect(settings.getByText('Changes apply to new sessions', { exact: false })).toBeVisible();
    await shot(page, '.pf-sheet', 'settings-chats-and-rules');

    await text.fill('Answer in one paragraph.\n- Name files with their paths.');
    await settings.getByRole('button', { name: 'Save rules' }).click();
    await expect.poll(() => page.evaluate(() => window.canvas!.getSettings().then((s) => s.communicationRules))).toEqual({ on: true, text: 'Answer in one paragraph.\n- Name files with their paths.' });
    await shot(page, '.pf-sheet', 'settings-rules-edited');
    await settings.getByRole('button', { name: 'Reset to default' }).click();
    await expect.poll(() => page.evaluate(() => window.canvas!.getSettings().then((s) => s.communicationRules))).toEqual({ on: true, text: null });
    await expect(text).toHaveValue(/^Answer directly using natural, concise language\./);
    await rulesOn.click();
    await expect.poll(() => page.evaluate(() => window.canvas!.getSettings().then((s) => s.communicationRules?.on))).toBe(false);
    await rulesOn.click();

    // Off: today's view again, at once, in the open chat.
    await clean.click();
    await expect(clean).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => page.evaluate(() => window.canvas!.getSettings().then((s) => s.cleanAnswers))).toBe(false);
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
    await expect(codex.locator('.t-process')).toHaveCount(0);
    // Today's view: its Activity row for the commentary and calls, and the tool-only turn's rows.
    await expect(codex.getByRole('button', { name: 'Activity · 3 steps' })).toBeVisible();
    await expect(codex.getByRole('button', { name: '2 commands' })).toBeVisible();
    await shot(page, '.chat-screen', 'codex-clean-answers-off');
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
