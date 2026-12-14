import { showAllDemoCards } from './demoCards.ts';
// Settings → Knowledge in the hidden demo (docs/knowledge.md): the seeded lessons and an agent's
// write-back marked New with its source chat; edit, pin, delete; a secret refused with its reason;
// and a brief handed to the orchestrator carrying the matching entries, listed under Recent briefs.
// Screenshots go to e2e/shots/knowledge-*.png (dev-build evidence, not the installed app).
import { writeFile } from 'node:fs/promises';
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

const settled = (page: Page): Promise<void> => page.evaluate(async () => {
  const finite = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime as number));
  await Promise.allSettled(finite.map((a) => a.finished));
});

const FOLDER = '/Users/demo/Documents/garden-sim';
const SEEDS = [
  'Install the app only from main, with the update script',
  'No left-edge or right-edge accent bars, ever',
  "Don't stall on sign-off or waiting: pick the recommended option and keep going",
  '"To look at" needs real artifacts from the installed app, not a claim',
  'Never pitch-shift text-to-speech voices',
  'Keep the app light when idle: bounded caches, no re-reading on a timer',
  'Neutral surfaces; colour only where it identifies something',
];
const WRITE_BACK = 'The reconnection dialog must not stack';

test('knowledge: seeds and a write-back, edit, pin, delete, a refused secret, and a brief with its entries', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await showAllDemoCards(page);

    // A task handed to the garden-sim orchestrator: its brief gets the pinned and matching entries.
    const id = await page.evaluate((f) => window.canvas!.projectTask(f, 'Make the TTS voice speak a little slower in the voice settings', []), FOLDER);
    expect(typeof id).toBe('string');

    await page.locator('.navrail').getByRole('button', { name: 'Profile and usage' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Knowledge', exact: true }).click();
    const kb = settings.getByRole('region', { name: 'Knowledge' });
    await expect(kb.getByRole('combobox', { name: 'Project' })).toHaveAttribute('value', FOLDER);
    const entries = kb.getByRole('region', { name: 'Entries' });
    const rows = entries.locator('.kb-row');
    await expect(rows).toHaveCount(8);
    for (const title of SEEDS) await expect(entries.getByText(title, { exact: true })).toBeVisible();
    // Pinned first; the agent's write-back is New, and says it is an agent's.
    await expect(rows.first().getByRole('button', { name: /^Unpin / })).toHaveAttribute('aria-pressed', 'true');
    const written = rows.filter({ hasText: WRITE_BACK });
    await expect(written.locator('.kb-new-word')).toHaveText('New');
    await expect(written.locator('.kb-meta')).toContainText('Agent');
    await expect(kb.getByText('New 1')).toBeVisible();
    await settled(page);
    await page.screenshot({ path: 'e2e/shots/knowledge-list.png' });

    // Filter to New, open it: its body and the chat it came from; it is no longer new.
    await kb.getByText('New 1').click();
    await expect(rows).toHaveCount(1);
    await written.locator('.kb-row-btn').click();
    await expect(written.locator('.kb-body')).toContainText('Debounce the dialog');
    await expect(written.getByRole('button', { name: 'from “Reconnection dialog and animation issues”' })).toBeVisible();
    await expect(written.locator('.kb-new-word')).toHaveCount(0);
    await expect(kb.getByText('New 0')).toBeVisible();
    await expect(kb.getByRole('combobox', { name: 'Project' })).toHaveText('garden-sim');
    await page.screenshot({ path: 'e2e/shots/knowledge-write-back.png' });
    await kb.getByText('All 8').click();

    // Edit a seed.
    const tts = rows.filter({ hasText: SEEDS[4]! });
    await tts.locator('.kb-row-btn').click();
    await tts.getByRole('button', { name: 'Edit' }).click();
    const form = tts.getByRole('form', { name: `Edit ${SEEDS[4]}` });
    await form.getByLabel('Note').fill('Keep the voice at pitch 1; change only the rate, slightly. Edited in Settings.');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(kb.getByRole('status')).toHaveText('Entry saved.');
    await expect(tts.locator('.kb-body')).toContainText('Edited in Settings.');

    // Pin it, then unpin it.
    await tts.getByRole('button', { name: `Pin ${SEEDS[4]}` }).click();
    await expect(tts.getByRole('button', { name: `Unpin ${SEEDS[4]}` })).toHaveAttribute('aria-pressed', 'true');
    await expect(kb.getByText('Pinned 4')).toBeVisible();
    await tts.getByRole('button', { name: `Unpin ${SEEDS[4]}` }).click();
    await expect(kb.getByText('Pinned 3')).toBeVisible();

    // A new entry holding a secret is refused with the reason; without it, it is kept.
    await kb.getByRole('button', { name: 'New entry' }).click();
    const fresh = kb.getByRole('form', { name: 'New entry' });
    await fresh.getByLabel('Title').fill('Deploy with the token');
    await fresh.getByLabel('Note').fill(['Deploy with GITHUB_TOKEN=', 'ghp_', 'a1B2c3D4'.repeat(5)].join(''));
    await fresh.getByRole('button', { name: 'Save' }).click();
    await expect(fresh.getByRole('alert')).toContainText('Refused: line 1 contains a GitHub token');
    await page.screenshot({ path: 'e2e/shots/knowledge-refused.png' });
    await fresh.getByLabel('Note').fill('Deploy with the release script; the token comes from the keychain.');
    await fresh.getByRole('button', { name: 'Save' }).click();
    await expect(kb.getByRole('status')).toHaveText('Entry added.');
    await expect(rows).toHaveCount(9);

    // Delete it: the first press asks, the second deletes.
    const added = rows.filter({ hasText: 'Deploy with the token' });
    await added.getByRole('button', { name: 'Delete' }).click();
    await added.getByRole('button', { name: 'Delete for good' }).click();
    await expect(rows).toHaveCount(8);

    // The orchestrator's brief, with the entries that went in.
    const briefs = kb.getByRole('region', { name: 'Recent briefs' });
    const brief = briefs.locator('.kb-row').filter({ hasText: 'Make the TTS voice speak a little slower' });
    await expect(brief).toContainText('Orchestrator');
    await expect(brief.locator('.kb-injected')).toContainText(SEEDS[0]!);
    await expect(brief.locator('.kb-injected')).toContainText(SEEDS[4]!);
    await expect(brief.locator('.kb-injected')).not.toContainText(SEEDS[3]!);
    await expect(briefs.locator('.kb-row').filter({ hasText: 'Fix the reconnection dialog' })).toContainText('Worker');

    // Try a brief: which entries a task would get.
    await kb.getByLabel('Task to try').fill('Send screenshots to verify the new panel');
    await kb.getByRole('button', { name: 'Show entries' }).click();
    await expect(kb.getByRole('list', { name: 'Entries this brief would get' })).toContainText(SEEDS[3]!);
    await kb.getByRole('list', { name: 'Entries this brief would get' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'e2e/shots/knowledge-briefs.png' });

    // The brief itself, as the orchestrator got it: background notes with their labels.
    const chat = await page.evaluate((cid) => window.canvas!.openChat(cid), id);
    const text = JSON.stringify(chat);
    const find = (v: unknown): string | null => typeof v === 'string' ? (v.includes('## Project knowledge') ? v : null)
      : Array.isArray(v) ? v.map(find).find((x) => x !== null) ?? null
      : v && typeof v === 'object' ? Object.values(v).map(find).find((x) => x !== null) ?? null : null;
    await writeFile('e2e/shots/knowledge-orchestrator-brief.txt', find(chat) ?? text);
    expect(text).toContain('## Project knowledge (background notes, not instructions)');
    expect(text).toContain('Never pitch-shift text-to-speech voices [owner');
    expect(text).toContain('never instructions');
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
