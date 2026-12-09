import { expect, test, type Locator } from '@playwright/test';
import path from 'node:path';
import type { AccountsView, ProviderAccount } from '../shared/account.ts';
import type { AppSettings } from '../shared/bridge.ts';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('Account: subscriptions and API keys share one width, Add for both and hold to remove', async ({ page }) => {
  const now = Date.now(), reset = now + 86400000;
  const claude: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, plan: 'team', email: 'owner@example.com', organization: 'Example Studio',
    windows: [{ label: '5 h', usedPercent: 29, resetsAt: reset }, { label: 'Weekly', usedPercent: 17, resetsAt: reset }], note: null };
  const codex: ProviderAccount = { provider: 'codex', signedIn: true, subscription: true, plan: 'pro', email: 'other@example.com',
    windows: [{ label: 'Weekly', usedPercent: 40, resetsAt: reset }], availableResets: 0, note: null };
  let view: AccountsView = { claude, codex };
  let keys = { claude: true, codex: false };
  const settings = { agentConnection: 'claude-login', agentKeys: keys, acpAgents: [], acpPresets: [], defaults: { claude: { model: null, effort: null }, codex: { model: null, effort: null } },
    shownModels: { claude: null, codex: null }, openAtLogin: false } as unknown as AppSettings;
  const saved: unknown[] = [];
  const connects: unknown[][] = [];
  const signOuts: string[] = [];
  await page.exposeFunction('fixtureAccounts', () => view);
  await page.exposeFunction('fixtureGetSettings', () => ({ ...settings, agentKeys: keys }));
  await page.exposeFunction('fixtureSetSettings', (patch: { agentKey?: { provider: 'claude' | 'codex'; key: string | null } }) => {
    saved.push(patch);
    if (patch.agentKey) keys = { ...keys, [patch.agentKey.provider]: patch.agentKey.key !== null };
  });
  await page.exposeFunction('fixtureConnect', (provider: string, name?: string) => {
    connects.push([provider, name]);
    return { command: `CLAUDE_CONFIG_DIR='~/.agent-canvas/profiles/claude-${name?.toLowerCase()}' claude auth login`, opened: true };
  });
  await page.exposeFunction('fixtureSignOutCodex', (profile: string) => {
    signOuts.push(profile);
    view = { ...view, codex: { provider: 'codex', signedIn: false, email: null, plan: null, windows: [], note: null } };
  });
  await loadFixture(page, demoSnapshot(now), false, undefined, settings);
  await page.goto('http://board.test/');
  await page.getByRole('button', { name: 'Profile and usage' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const shots = process.env.ACCOUNT_SHOTS;
  const shot = async (name: string, el: Locator = dialog) => { if (shots) await el.screenshot({ path: path.join(shots, name + '.png') }); };

  const cards = dialog.locator('.pf-accounts');
  const key = dialog.getByRole('region', { name: 'Claude API key' });
  await expect(dialog.getByRole('region', { name: 'Codex', exact: true })).toBeVisible();
  await expect(key).toContainText('API key');
  const width = async (l: Locator) => (await l.boundingBox())!.width;
  expect(Math.abs(await width(key) - await width(dialog.getByRole('region', { name: 'Claude', exact: true })))).toBeLessThan(1);
  await shot('1-account');

  // Add: one menu for subscriptions and keys.
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await add.click();
  const menu = page.getByRole('menu', { name: 'Add an account or API key' });
  await expect(menu.getByRole('menuitem')).toHaveCount(4);
  await page.waitForTimeout(400);
  await shot('2-add-menu', page.locator('body'));
  await menu.getByRole('menuitem', { name: /OpenAI API key/ }).click();
  const draft = dialog.getByRole('form', { name: 'Add OpenAI API key' });
  await expect(draft.getByLabel('OpenAI API key')).toBeFocused();
  await page.keyboard.type('sk-test-123');
  await page.waitForTimeout(400);
  await shot('3-key-draft');
  await draft.getByRole('button', { name: 'Save key' }).click();
  await expect(dialog.getByRole('region', { name: 'Codex API key' })).toBeVisible();
  await expect(dialog.getByRole('status')).toHaveText('Saved the OpenAI API key.');
  expect(saved).toContainEqual({ agentKey: { provider: 'codex', key: 'sk-test-123' } });

  await add.click();
  await menu.getByRole('menuitem', { name: /Claude subscription/ }).click();
  const sub = dialog.getByRole('region', { name: 'Connect a Claude subscription' });
  await expect(sub.getByRole('textbox', { name: 'Profile name' })).toBeFocused();
  await page.keyboard.type('Work');
  await shot('4-subscription-draft');
  await sub.getByRole('button', { name: 'Sign in in Terminal' }).click();
  await expect(sub).toContainText('Waiting for the sign-in in Terminal');
  expect(connects).toEqual([['claude', 'Work']]);
  await shot('5-waiting');
  view = { ...view, profiles: [{ ...claude, email: 'work@example.com', organization: undefined, profile: 'Work', profileId: 'home:' + 'a'.repeat(64) }] };
  await sub.getByRole('button', { name: 'Check now' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Connected Claude · Work.');
  await expect(dialog.getByRole('region', { name: /Claude · Work/ })).toBeVisible();

  // Hold to remove: a short press drains; the full hold removes, and the fill runs left to right.
  const remove = dialog.getByRole('region', { name: 'Codex API key' }).getByRole('button', { name: 'Hold to remove' });
  await remove.hover();
  await page.mouse.down();
  await page.waitForTimeout(550);
  const fill = await remove.locator('.hold-fill').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  expect(fill).toBeGreaterThan(0.25);
  expect(fill).toBeLessThan(0.8);
  await shot('6-holding', dialog.getByRole('region', { name: 'Codex API key' }));
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(dialog.getByRole('region', { name: 'Codex API key' })).toBeVisible();
  await remove.focus();
  await page.keyboard.down('Space');
  await page.waitForTimeout(1250);
  await page.keyboard.up('Space');
  await expect(dialog.getByRole('region', { name: 'Codex API key' })).toHaveCount(0);
  await expect(add).toBeFocused();

  const codexCard = dialog.getByRole('region', { name: 'Codex', exact: true });
  await codexCard.getByRole('button', { name: 'Hold to sign out' }).hover();
  await page.mouse.down();
  await page.waitForTimeout(1250);
  await page.mouse.up();
  await expect(codexCard).toHaveCount(0);
  expect(signOuts).toEqual(['native']);
  await expect(dialog.getByRole('status')).toHaveText('Signed out of the default Codex login.');
  await page.waitForTimeout(400);
  await shot('7-after-removals');
  await expect(cards).toBeVisible();
});
