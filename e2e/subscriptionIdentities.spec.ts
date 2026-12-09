import { expect, test } from '@playwright/test';
import path from 'node:path';
import type { AccountsView, ProviderAccount } from '../shared/account.ts';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });
test('Account keeps the right plan, organization and quota with each CLI login across refresh and reload', async ({ page }) => {
  const now = Date.now(), reset = now + 3 * 86400000;
  const paid: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, email: 'sam.lee@example.com',
    plan: 'Claude Team', organization: 'Example Studio', profile: 'Studio login', profileId: 'studio',
    windows: [{ label: '5 h', usedPercent: 0, resetsAt: now + 3600000 }, { label: 'Weekly', usedPercent: 47, resetsAt: reset }], note: null };
  const free: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, email: 'samlee@example.com', plan: 'free', windows: [], note: null };
  let data: AccountsView = { claude: free, codex: { ...free, provider: 'codex', email: 'sam.lee@example.com', plan: 'pro', organization: 'Personal',
    windows: [{ label: 'Weekly', usedPercent: 62, resetsAt: reset }], availableResets: 0 }, profiles: [paid] };
  await page.exposeFunction('fixtureAccounts', () => data);
  await loadFixture(page, demoSnapshot(now));
  await page.goto('http://board.test/');
  const open = () => page.locator('.navrail').getByRole('button', { name: 'Profile and usage' }).click();
  await open();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const primary = settings.getByRole('region', { name: 'Claude', exact: true });
  const named = settings.getByRole('region', { name: /Claude · Studio login/ });
  const codex = settings.getByRole('region', { name: 'Codex', exact: true });
  await expect(primary.locator('.pf-plan')).toHaveText('Free');
  await expect(primary).toContainText('samlee@example.com');
  await expect(primary).toContainText('Usage not reported');
  await expect(primary.getByRole('meter')).toHaveCount(0);
  await expect(named).toContainText('sam.lee@example.com');
  await expect(named).toContainText('Example Studio');
  await expect(named.getByRole('meter', { name: /5 h remaining/ })).toHaveAttribute('aria-valuenow', '100');
  await expect(codex.getByRole('meter', { name: /Weekly remaining/ })).toHaveAttribute('aria-valuenow', '38');
  await expect(codex).toContainText('Resets ');
  await page.evaluate(() => document.fonts.ready);
  const shot = async (name: string) => {
    if (process.env.SUBSCRIPTION_SHOTS) await settings.screenshot({ animations: 'disabled', path: path.join(process.env.SUBSCRIPTION_SHOTS, name + '.png') });
  };
  await shot('account-profiles');
  await page.setViewportSize({ width: 1100, height: 700 });
  await shot('account-narrow');
  data = { ...data, claude: { ...free, email: 'different@example.com', plan: null }, profiles: [{ ...paid, plan: null, windows: [
    { label: 'Weekly', usedPercent: 99, resetsAt: now - 1000 }] }] };
  await settings.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(primary.locator('.pf-plan')).toHaveText('Plan not reported');
  await expect(primary).toContainText('different@example.com');
  await expect(named).toContainText('Refresh usage');
  await expect(named.getByRole('meter')).toHaveCount(0);
  await expect(settings).not.toContainText('samlee@example.com');
  await page.reload();
  await open();
  await expect(primary).toContainText('different@example.com');
  await expect(named.locator('.pf-plan')).toHaveText('Plan not reported');
  await expect(codex.locator('.pf-plan')).toHaveText('Pro');
  await shot('after-login-change');
  await settings.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: /Claude subscription/ }).click();
  const draft = settings.getByRole('region', { name: 'Connect a Claude subscription' });
  await expect(draft.getByRole('radio', { name: /This Mac’s Claude login/ })).toBeDisabled();
  await expect(draft.getByRole('textbox', { name: 'Profile name' })).toBeFocused();
});
