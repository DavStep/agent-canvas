import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import { RunStore } from '../server/runs/store.ts';
import { evaluate } from '../server/runs/evaluate.ts';
import { parseRunOp, type QueuedRun, type RunOp } from '../shared/runs.ts';
import { session } from '../web/src/testSession.ts';
import { serveBoard } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1200, height: 760 } });

test('inspect and dismiss a legacy failed Continue on its orchestrator', async ({ page }, info) => {
  const now = Date.now();
  const s = demoSnapshot(now);
  const folder = 'garden-sim', cwd = '/work/garden-sim', id = 'project';
  s.sessions = [session({ id, folder, cwd, provider: 'codex', name: 'Orchestrator', lastPromptAt: now })];
  s.projectChats = { [cwd]: id };
  s.plans = [{ owner: id, title: 'Expand placement slots', createdAt: now, updatedAt: now, steps: [
    { id: 'first', title: 'Review placement rules' }, { id: 'next', title: 'Verify the change' },
  ] }];
  s.layout.zones = s.layout.zones.filter(z => z.folder === folder).map(z => ({ ...z, x: 0, y: 0 }));
  const run: QueuedRun = { id: 'run-example', requestKey: 'limit-reset:project:100', target: { kind: 'session', id },
    after: [], mode: 'all', handOff: false, by: 'owner', state: 'failed', createdAt: now - 86_400_000,
    prompt: 'Your previous turn was interrupted (a usage limit). Continue where you left off.',
    error: 'This chat uses model provider “canvas_openai”, which is no longer configured. Restore this provider’s configuration to continue.' };
  const file = info.outputPath('runs.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ version: 1, runs: [run], maxRunning: {} }));
  const store = await RunStore.load(file);
  const read = (queue: RunStore) => evaluate({ runs: queue.runs(), sessions: s.sessions, maxRunning: {}, now }).views;
  await page.exposeFunction('readFixture', async () => read(await RunStore.load(file)));
  await page.exposeFunction('applyFixture', async (op: RunOp) => {
    store.apply(parseRunOp(op), 'owner');
    await store.flush();
    return read(store);
  });
  await page.addInitScript(snapshot => {
    type Runs = NonNullable<typeof snapshot.runs>;
    const fixture = window as unknown as { readFixture(): Promise<Runs>; applyFixture(op: RunOp): Promise<Runs> };
    let publish: (runs: Runs) => void;
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: (s: typeof snapshot) => void) => {
        publish = runs => cb({ ...snapshot, generatedAt: Date.now(), runs });
        void fixture.readFixture().then(publish);
        return () => {};
      },
      runOp: async (op: RunOp) => publish(await fixture.applyFixture(op)),
      layoutOp: async () => {}, projectChat: async () => null, onOpenSession: () => () => {},
      accounts: async () => { throw Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      onPreview: () => () => {}, onPreviewZoom: () => () => {}, permissions: async () => ({ notifications: 'on' }),
    } });
  }, s);
  await serveBoard(page);
  await page.goto('http://board.test/');
  const notice = page.locator('.orchestrator-card').getByRole('button', { name: /^Did not start/ });
  const dialog = page.getByRole('dialog', { name: 'Did not start' });
  await notice.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByText(run.error!, { exact: true })).toBeVisible();
  await expect(dialog.getByText(run.prompt, { exact: true })).toBeVisible();
  await expect(dialog).toContainText('Automatic continuation after a usage limit');
  await expect(dialog).toContainText('run-example');
  await expect(dialog).toContainText('received a later prompt');
  await expect(dialog.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  if (process.env.FAILURE_NOTICE_SHOTS) await page.screenshot({ path: path.join(process.env.FAILURE_NOTICE_SHOTS, 'expanded.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(notice).toBeFocused();
  await notice.click();
  await dialog.getByRole('button', { name: 'Dismiss notice' }).focus();
  await page.keyboard.press('Space');
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: /Project orchestrator in/ })).toBeVisible();
  await expect(notice).toHaveCount(0);
  expect(JSON.parse(await fs.readFile(file, 'utf8')).dismissedFailures).toEqual([run]);
});
