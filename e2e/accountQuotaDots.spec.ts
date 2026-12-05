import { expect, test, type Locator } from '@playwright/test';
import path from 'node:path';
import type { AccountsView, ProviderAccount } from '../shared/account.ts';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

async function expectPrefix(surface: Locator, label: string, left: number, lit: number) {
  const meter = surface.getByRole('meter', { name: new RegExp(label + ' remaining$') });
  await expect(meter).toHaveAttribute('aria-valuenow', String(left));
  const cells = await meter.locator('circle').evaluateAll(dots => dots.map(el => ({
    x: el.getBoundingClientRect().x, lit: el.classList.contains('is-lit'), fill: getComputedStyle(el).fill,
  })).sort((a, b) => a.x - b.x));
  expect(cells).toHaveLength(20);
  expect(cells.map(c => c.lit)).toEqual(Array.from({ length: 20 }, (_, i) => i < lit));
  expect(new Set(cells.map(c => c.x)).size).toBe(20);
  if (lit > 0 && lit < 20) {
    expect(cells[0]!.fill).not.toBe(cells[lit]!.fill);
    expect(cells.every((cell, i) => cell.fill === cells[i < lit ? 0 : 19]!.fill)).toBe(true);
  }
}

test('popover and Account light the same leftmost dots across refresh and navigation', async ({ page }) => {
  const now = Date.now(), reset = now + 86400000;
  const primary: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, plan: 'max', email: null, windows: [], note: null };
  const team: ProviderAccount = { ...primary, profile: 'Studio', profileId: 'studio', organization: 'Example team', plan: 'team',
    windows: [{ label: '5 h', usedPercent: 89, resetsAt: reset }, { label: 'Weekly', usedPercent: 29, resetsAt: reset }] };
  const view: AccountsView = { claude: primary, codex: { ...primary, provider: 'codex', plan: 'pro' }, profiles: [team] };
  await page.exposeFunction('fixtureAccounts', () => view);
  await loadFixture(page, demoSnapshot(now));
  await page.goto('http://board.test/');
  const ring = page.getByRole('button', { name: /Claude limits · Team/ });
  const pop = page.locator('.quota-pop:popover-open');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const card = settings.getByRole('region', { name: /Claude · Studio/ });
  const shot = async (element: Locator, name: string) => {
    if (process.env.QUOTA_DOT_SHOTS) await element.screenshot({ animations: 'disabled', path: path.join(process.env.QUOTA_DOT_SHOTS, name + '.png') });
  };
  const notify = () => page.evaluate(() => window.dispatchEvent(new Event('fixture-accounts-changed')));
  for (const surface of [pop, card]) {
    await ring.press('Enter');
    if (surface === card) {
      await pop.getByRole('button', { name: 'Manage this profile' }).click();
      await expect(card).toBeFocused();
      await expect(card.getByRole('button', { name: 'Sign out of this profile' })).toBeVisible();
      await expect(card).toContainText('For optional Claude work under the 5 h limit');
      await expect(settings.getByRole('navigation').getByRole('button', { name: 'Usage', exact: true })).toHaveCount(0);
    }
    await expectPrefix(surface, '5 h', 11, 2);
    await expectPrefix(surface, 'Weekly', 71, 14);
    await expect(surface).toContainText('Resets ');
    await shot(surface === card ? settings : pop, surface === pop ? 'quota-popover' : 'quota-account');
    team.windows[0]!.usedPercent = 100;
    team.windows[1]!.usedPercent = 0;
    await notify();
    await expectPrefix(surface, '5 h', 0, 0);
    await expectPrefix(surface, 'Weekly', 100, 20);
    team.windows[0]!.usedPercent = null;
    team.windows[1]!.resetsAt = now - 1000;
    await notify();
    await expect(surface.getByRole('meter')).toHaveCount(0);
    await expect(surface).toContainText('Not reported');
    await expect(surface).toContainText('Refresh usage');
    if (surface === pop) {
      await page.keyboard.press('Escape');
      team.windows[0]!.usedPercent = 89;
      team.windows[1] = { label: 'Weekly', usedPercent: 29, resetsAt: reset };
      await notify();
    }
  }
  const nav = settings.getByRole('navigation', { name: 'Settings sections' });
  await nav.getByRole('button', { name: 'Account' }).press('ArrowDown');
  await expect(nav.getByRole('button', { name: 'Agents' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(nav.getByRole('button', { name: 'Account' })).toBeFocused();
  await expect(nav.getByRole('button', { name: 'Account' })).toHaveAttribute('aria-current', 'page');
  await expect(settings.getByText('Local activity history', { exact: true })).toBeVisible();
  await expect(settings.locator('.us-metrics')).toHaveCount(0);
});
