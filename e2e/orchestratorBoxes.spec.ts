import { expect, test } from '@playwright/test';
import path from 'node:path';
import { session } from '../web/src/testSession.ts';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';
import { pickDropdown } from './dropdown.ts';
import type { AppSettings } from '../shared/bridge.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test("a project's other orchestrators hang under its card with their login and state, and open their chat", async ({ page }) => {
  const now = Date.now();
  const snapshot = demoSnapshot(now);
  const folder = 'garden-dashboard', cwd = snapshot.sessions.find(s => s.folder === folder)!.cwd!;
  snapshot.sessions.push(
    session({ id: 'project', name: 'Dashboard orchestrator', folder, cwd, stateSince: now }),
    session({ id: 'acp:work', name: 'Opus orchestrator · Claude · Work', folder, cwd, state: 'working', stateSince: now - 60_000, provider: 'acp' }),
    session({ id: 'codex:second', name: 'Sol orchestrator', folder, cwd, state: 'idle', stateSince: now - 3_600_000, provider: 'codex' }));
  snapshot.projectChats = { [cwd]: 'project' };
  snapshot.projectConversations = [
    { id: 'project', folder: cwd, connection: 'claude-login' },
    { id: 'acp:work', folder: cwd, connection: 'claude-login', profile: 'claude-opus-5-5|high', agent: 'claude-work' },
    { id: 'codex:second', folder: cwd, connection: 'codex-login', profile: 'gpt-6.2-sol|high' },
  ];
  const settings = { agentConnection: 'claude-login', agentKeys: { claude: false, codex: false }, acpPresets: [], openAtLogin: false,
    acpAgents: [{ id: 'claude-work', name: 'Work', command: 'claude-agent-acp', args: [], env: { CLAUDE_CONFIG_DIR: '/profiles/claude-work' }, icon: 'claude' }],
    defaults: { claude: { model: null, effort: null }, codex: { model: null, effort: null } }, shownModels: { claude: null, codex: null } } as unknown as AppSettings;
  await loadFixture(page, snapshot, false, undefined, settings);
  await page.goto('http://board.test/');
  await page.getByTitle('Fit all zones (F)').click();
  const zone = page.locator('[data-zone-id="folder:garden-dashboard"]');
  const card = zone.locator('.orchestrator-card');
  const others = card.getByRole('list', { name: 'Other orchestrators in this project' });
  await expect(others.getByRole('button')).toHaveCount(2);
  const work = others.getByRole('button', { name: /^Claude · Work orchestrator/ });
  await expect(work).toContainText('Working');
  await expect(work).toHaveAttribute('data-ink', 'working');
  await expect(others.getByRole('button', { name: /^Codex subscription orchestrator/ })).toBeVisible();
  // They are not cards of their own, and the next card in the column starts below them.
  await expect(page.locator('article.card[data-card-id="acp:work"]')).toHaveCount(0);
  const hang = (await others.boundingBox())!;
  const below = await zone.locator('article.card:not(.orchestrator-card)').evaluateAll((els, x) => els.map(e => e.getBoundingClientRect())
    .filter(r => Math.abs(r.left - x) < 40).map(r => r.top), (await card.boundingBox())!.x);
  for (const top of below) if (top > hang.y - 4) expect(top).toBeGreaterThanOrEqual(hang.y + hang.height);
  if (process.env.ORCH_SHOTS) {
    await pickDropdown(page.getByRole('combobox', { name: 'Board zone' }), 'folder:garden-dashboard');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(process.env.ORCH_SHOTS, 'orchestrator-boxes.png') });
  }
  await work.click();
  await expect(page).toHaveURL(/acp(:|%3A)work/);
});
