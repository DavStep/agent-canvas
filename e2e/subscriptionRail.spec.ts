import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import type { AccountsView, ProviderAccount } from '../shared/account.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

function fixture(): AccountsView {
  const future = Date.now() + 86400000;
  const claude: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, plan: 'free',
    email: 'member@example.com', organization: 'Personal', organizationId: 'personal', windows: [], note: null };
  return { claude, codex: { ...claude, provider: 'codex', plan: 'pro', windows: [{ label: 'Weekly', usedPercent: 100, resetsAt: future }] },
    profiles: [{ ...claude, profile: 'Studio login', profileId: 'studio', organization: 'Studio', organizationId: 'team', plan: 'team',
      windows: [{ label: '5 h', usedPercent: 0, resetsAt: future }, { label: 'Weekly', usedPercent: 47, resetsAt: future }] }] };
}

async function refresh(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-accounts-changed')));
}

async function shot(page: Page, name: string) {
  if (process.env.SUBSCRIPTION_SHOTS) {
    await page.screenshot({ path: path.join(process.env.SUBSCRIPTION_SHOTS, name + '.png'), animations: 'disabled',
      clip: name === 'short-rail' ? { x: 0, y: 0, width: 460, height: page.viewportSize()!.height }
        : { x: 0, y: page.viewportSize()!.height - 345, width: 460, height: 345 } });
  }
}

test('real rail shows each login in both drawer states and keeps the selected profile through refresh', async ({ page }) => {
  let data = fixture();
  await page.exposeFunction('fixtureAccounts', () => data);
  await loadFixture(page, demoSnapshot(Date.now()));
  await page.goto('http://board.test/');
  const nav = page.getByRole('navigation', { name: 'Canvas navigation' });
  const rings = nav.getByRole('group', { name: 'Connected subscriptions' }).getByRole('button', { name: /limits ·/ });
  const team = nav.getByRole('button', { name: /Claude limits · Team · Studio login/ });
  const free = nav.getByRole('button', { name: /Claude limits · Free/ });
  const pro = nav.getByRole('button', { name: /Codex limits · Pro/ });
  const details = nav.locator('.quota-pop:popover-open');
  await expect(rings).toHaveCount(3);
  await expect(nav.getByRole('button', { name: 'Scroll subscriptions down' })).toHaveCount(0);
  await expect(free).toHaveAccessibleName(/Personal.*Usage not reported/);
  await expect(free.locator('.remaining')).toHaveCount(0);
  await expect(pro).toHaveAccessibleName(/Weekly: 0% left · resets/);
  await expect(team.locator('.remaining')).toHaveAttribute('stroke-dasharray', '53 100');
  const toggle = nav.getByRole('button', { name: 'Toggle Sessions sidebar' });
  for (const drawer of ['expanded', 'collapsed']) {
    await expect(toggle).toHaveAttribute('aria-expanded', String(drawer === 'expanded'));
    for (const ring of [free, pro, team]) {
      await expect(ring).toBeInViewport({ ratio: 1 });
      await ring.click();
      await expect(details).toBeVisible();
      if (ring === team) {
        await expect(details).toContainText('Studio login');
        await expect(details.getByRole('meter', { name: 'Claude 5 h remaining' })).toHaveAttribute('aria-valuenow', '100');
        await expect(details).toContainText('53% left');
        await expect(details).toContainText('Resets ');
        await shot(page, drawer + '-three-profiles');
      } else if (ring === free) {
        await expect(details).toContainText('Usage not reported');
        await expect(details.getByRole('meter')).toHaveCount(0);
      } else await expect(details.getByRole('meter')).toHaveAttribute('aria-valuenow', '0');
      await page.keyboard.press('Escape');
    }
    if (drawer === 'expanded') await toggle.click();
  }
  await team.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(free.locator('.quota-hint')).toBeVisible();
  await page.keyboard.press('Tab');
  await team.press('Enter');
  const studio = data.profiles![0]!;
  data.profiles = [{ ...studio, profile: 'Archive', profileId: 'archive', organization: 'Archive', organizationId: 'archive',
    plan: null, windowsFromEvents: true }, { ...studio, windows: [{ label: 'Weekly', usedPercent: 90, resetsAt: Date.now() - 1000 }] }];
  await refresh(page);
  await expect(rings).toHaveCount(4);
  await expect(details).toContainText('Refresh usage');
  await expect(details.getByRole('meter')).toHaveCount(0);
  await expect(details).toContainText('Studio login');
  await expect(team.locator('.remaining')).toHaveCount(0);
  await expect(nav.getByRole('button', { name: /Archive.*Usage not reported/ })).toHaveAccessibleName(/Plan not reported/);
  // A changed organization with the same displayed name must retire the open details.
  data.profiles = [{ ...studio, organizationId: 'different-studio' }];
  await refresh(page);
  await expect(details).toHaveCount(0);
  await expect(rings).toHaveCount(3);
  await team.click();
  await expect(details).toContainText('Studio login');
  data.profiles = [{ ...studio, signedIn: false }];
  await refresh(page);
  await expect(rings).toHaveCount(2);
  await expect(details).toHaveCount(0);
  await page.reload();
  await expect(rings).toHaveCount(2);
  await expect(free).toBeInViewport();
  await expect(team).toHaveCount(0);
});

test('short rail scrolls the accounts independently of Update and the avatar', async ({ page }) => {
  const data = fixture(), first = data.profiles![0]!;
  data.profiles = Array.from({ length: 16 }, (_, i) => ({ ...first, profileId: String(i), profile: 'Login ' + i }));
  await page.exposeFunction('fixtureAccounts', () => data);
  await loadFixture(page, demoSnapshot(Date.now()));
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto('http://board.test/');
  const group = page.getByRole('group', { name: 'Connected subscriptions' });
  await expect(group.getByRole('button')).toHaveCount(18);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('fixture-app-update', { detail: { status: 'available', failed: false } })));
  const update = page.getByTestId('update-app');
  const avatar = page.getByRole('button', { name: 'Profile and usage' });
  await expect(update).toBeInViewport({ ratio: 1 });
  await expect(avatar).toBeInViewport({ ratio: 1 });
  const positions = [await update.boundingBox(), await avatar.boundingBox()];
  const overflow = await group.evaluate(el => ({ scroll: el.scrollHeight > el.clientHeight, bar: getComputedStyle(el, '::-webkit-scrollbar').width }));
  expect(overflow).toEqual({ scroll: true, bar: '5px' });
  const down = page.getByRole('button', { name: 'Scroll subscriptions down' });
  await expect(down).toBeInViewport({ ratio: 1 });
  await down.click();
  expect(await group.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Scroll subscriptions up' }).click();
  await expect.poll(() => group.evaluate(el => el.scrollTop)).toBe(0);
  const last = group.getByRole('button').last();
  await last.focus();
  await expect(last).toBeInViewport({ ratio: 1 });
  await last.press('Enter');
  await expect(page.locator('.quota-pop:popover-open')).toContainText('Login 15');
  expect(await update.boundingBox()).toEqual(positions[0]);
  expect(await avatar.boundingBox()).toEqual(positions[1]);
  await shot(page, 'short-rail');
});
