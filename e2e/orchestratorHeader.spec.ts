import path from 'node:path';
import { test, expect } from '@playwright/test';
import { demoSnapshot } from '../server/demo.ts';
import type { ProjectChoice } from '../shared/projectConversations.ts';
import { session } from '../web/src/testSession.ts';
import { serveBoard } from './boardFixture.ts';

// A project orchestrator's panel: named for its project on one row, Switch beside the header's
// buttons, and the worker for the next message chosen in the composer ("Worker · Auto").
const shots = process.env.ORCHESTRATOR_HEADER_SHOTS;
test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

test('the orchestrator panel names its project and keeps its controls where they act', async ({ page }) => {
  const now = Date.now();
  const s = demoSnapshot(now);
  const zone = s.layout.zones[0]!;
  const folder = zone.folder!, cwd = '/work/' + folder;
  s.sessions = [session({ id: 'orch', folder, cwd, name: `Project orchestrator · ${folder}`, lastPromptAt: now })];
  s.layout.zones = [{ ...zone, x: 0, y: 0 }];
  s.projectChats = { [cwd]: 'orch' };
  s.projectConversations = [{ id: 'orch', folder: cwd, connection: 'claude-login' }];
  const workers: ProjectChoice[] = [
    { provider: 'claude', connection: 'claude-login', model: 'opus', effort: 'high', label: 'Opus · High' },
    { provider: 'codex', connection: 'codex-login', model: 'gpt', effort: 'medium', label: 'GPT · Medium' },
  ];
  const coordinators: ProjectChoice[] = [{ ...workers[0]!, chat: 'orch', main: true }, { ...workers[1]!, account: 'Codex · Home' }];
  await page.addInitScript(({ s, cwd, workers, coordinators }) => {
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: (v: typeof s) => void) => { queueMicrotask(() => cb(s)); return () => {}; },
      layoutOp: async () => {}, projectChat: async () => 'orch', onOpenSession: () => () => {},
      accounts: async () => { throw Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      onPreview: () => () => {}, onPreviewZoom: () => () => {}, permissions: async () => ({ notifications: 'on' }),
      projectChoices: async (_origin: string, kind: string) => kind === 'worker' ? workers : coordinators,
      projectTask: async (...args: unknown[]) => { (window as unknown as { started: unknown[] }).started = args; return 'orch-2'; },
      openChat: async (sessionId: string) => ({ sessionId, title: s.sessions[0]!.name, cwd, provider: 'claude', owner: 'here', turn: 'idle',
        hasOlder: false, model: null, models: [], modes: [], mode: '', items: [
          { kind: 'user', id: 'u1', text: 'Tidy the orchestrator header', images: [], at: Date.now() - 60_000 },
          { kind: 'assistant', id: 'a1', text: 'On it.', at: Date.now() - 50_000 }] }),
      closeChat: () => {}, onChat: () => () => {}, markSeen: async () => {},
    } });
  }, { s, cwd, workers, coordinators });
  await serveBoard(page);
  await page.goto('http://board.test/');

  await page.getByRole('button', { name: /Project orchestrator in/ }).click();
  const panel = page.locator('.chat-screen.is-panel');
  await expect(panel.locator('.cs-heading h1')).toHaveText(`${zone.name} orchestrator`);
  await expect(panel.locator('.panel-location')).toHaveCount(0);
  await expect(panel.locator('.project-routing')).toHaveCount(0);
  const worker = panel.locator('.cp-bar').getByRole('button', { name: 'Worker: Auto' });
  await expect(worker).toBeVisible();
  if (shots) await panel.screenshot({ path: path.join(shots, 'orchestrator-panel.png') });

  await panel.locator('.cs-window').getByRole('button', { name: 'Switch orchestrator' }).click();
  const switchMenu = page.getByRole('menu', { name: 'Switch orchestrator' });
  await expect(switchMenu.getByRole('menuitemradio', { name: /Opus/ })).toHaveAttribute('aria-checked', 'true');
  if (shots) await page.screenshot({ path: path.join(shots, 'switch-menu.png') });

  // An orchestrator with no conversation yet opens in the chat, empty; the first message starts it.
  await switchMenu.getByRole('menuitemradio', { name: /GPT/ }).click();
  await expect(panel.locator('.t-empty')).toContainText('New conversation with GPT · Medium on Codex · Home');
  await expect(panel.locator('.cs-heading h1')).toHaveText(`${zone.name} orchestrator`);
  await expect(panel.getByRole('button', { name: /^Worker:/ })).toHaveCount(0);
  if (shots) await panel.screenshot({ path: path.join(shots, 'switch-draft.png') });
  await panel.locator('.cs-window').getByRole('button', { name: 'Switch orchestrator' }).click();
  await expect(switchMenu.getByRole('menuitemradio', { name: /GPT/ })).toHaveAttribute('aria-checked', 'true');
  // Picking the open conversation goes back to it.
  await switchMenu.getByRole('menuitemradio', { name: /Opus/ }).click();
  await expect(panel.locator('.t-empty')).toHaveCount(0);
  await expect(panel.getByText('On it.')).toBeVisible();

  await panel.locator('.cs-window').getByRole('button', { name: 'Switch orchestrator' }).click();
  await switchMenu.getByRole('menuitemradio', { name: /GPT/ }).click();
  await panel.getByRole('textbox').fill('Plan the release');
  await panel.getByRole('textbox').press('Enter');
  await expect.poll(() => page.evaluate(() => (window as unknown as { started?: unknown[] }).started))
    .toEqual([cwd, 'Plan the release', [], 'gpt|medium', undefined, 'codex-login', undefined]);
  await expect(panel.locator('.t-empty')).toHaveCount(0);

  await page.getByRole('button', { name: /Project orchestrator in/ }).click();
  await expect(panel.getByText('On it.')).toBeVisible();
  await worker.click();
  const workerMenu = page.getByRole('menu', { name: 'Worker for the next message' });
  await expect(workerMenu).toContainText('Which model does the work for your next message');
  await expect(workerMenu.getByRole('menuitemradio', { name: /Auto/ })).toHaveAttribute('aria-checked', 'true');
  if (shots) await page.screenshot({ path: path.join(shots, 'worker-menu.png') });
  await workerMenu.getByRole('menuitemradio', { name: /GPT/ }).click();
  await expect(panel.locator('.cp-bar').getByRole('button', { name: 'Worker: GPT · Medium' })).toBeVisible();
  if (shots) await panel.screenshot({ path: path.join(shots, 'worker-picked.png') });
});
