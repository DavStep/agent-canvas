import { expect, test } from '@playwright/test';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';
import { signOutFixture } from './claudeSignOutFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });
for (const native of [false, true]) test(`Settings signs out only the ${native ? 'native' : 'named'} Claude login`, async ({ page }) => {
  const f = await signOutFixture();
  try {
    await page.exposeFunction('fixtureAccounts', f.accounts);
    await page.exposeFunction('fixtureSignOutClaude', f.signOut);
    await loadFixture(page, demoSnapshot(Date.now()));
    await page.goto('http://board.test/');
    const rail = page.getByRole('group', { name: 'Connected subscriptions' });
    const team = rail.getByRole('button', { name: /Claude limits · Team/ });
    const max = rail.getByRole('button', { name: /Claude limits · Max/ });
    const clicked = native ? max : team, survivor = native ? team : max;
    const dir = native ? f.native : f.team;
    await clicked.click();
    if (!native && process.env.SIGNOUT_SHOTS) await page.locator('.quota-pop:popover-open').screenshot({
      animations: 'disabled', path: path.join(process.env.SIGNOUT_SHOTS, 'popover-after.png') });
    await expect(page.locator('.quota-pop:popover-open').getByRole('button')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Profile and usage' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const card = settings.getByRole('region', { name: native ? 'Claude' : /Claude · Studio login/, exact: native });
    await expect(card).toBeVisible();
    const named = settings.getByRole('region', { name: /Claude · Studio login/ });
    const weekly = named.getByRole('meter', { name: /Weekly remaining/ });
    await expect(weekly).toHaveAttribute('aria-valuenow', '53');
    await expect(weekly.locator('circle.is-lit')).toHaveCount(11);
    await expect(weekly.locator('circle')).toHaveCount(20);
    await expect(named.getByRole('meter', { name: /5 h remaining/ }).locator('.is-lit')).toHaveCount(20);
    await expect(settings.getByRole('region', { name: 'Codex', exact: true }).getByRole('meter').locator('.is-lit')).toHaveCount(0);
    const shot = async (name: string) => {
      if (process.env.SIGNOUT_SHOTS && !native) await settings.screenshot({ animations: 'disabled', path: path.join(process.env.SIGNOUT_SHOTS, name + '.png') });
    };
    await shot('account-after');
    const start = card.getByRole('button', { name: 'Hold to sign out' });
    await expect(card).toContainText(native ? 'Signs Claude Code out on this Mac' : 'Signs this profile out');
    // A short press drains and signs nothing out.
    const hold = async (ms: number) => { await start.hover(); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up(); };
    await hold(300);
    await page.waitForTimeout(1200);
    await expect(card).toBeVisible();
    await expect(card.getByRole('alert')).toHaveCount(0);
    await writeFile(path.join(dir, 'fail'), 'synthetic failure');
    await hold(1300);
    await expect(card.getByRole('alert')).toContainText('Claude could not complete sign-out');
    await expect(card).not.toContainText('private fixture diagnostic');
    await shot('target-confirmation');
    await rm(path.join(dir, 'fail'));
    await hold(1300);
    await expect(card).toHaveCount(0);
    await expect(settings.getByRole('status')).toContainText('Signed out of');
    await expect(card.getByRole('meter')).toHaveCount(0);
    await settings.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(clicked).toHaveCount(0);
    await expect(survivor).toBeVisible();
    await page.reload();
    await expect(rail.getByRole('button')).toHaveCount(2);
    await survivor.click();
    await expect(page.locator('.quota-pop:popover-open')).toContainText(native ? '53% left' : 'Usage not reported');
    await page.keyboard.press('Escape');
    await rail.getByRole('button', { name: /Codex limits · Pro/ }).click();
    await expect(page.locator('.quota-pop:popover-open')).toContainText('0% left');
    for (const d of [f.native, f.team]) expect(await f.history(d)).toBe('Synthetic conversation');
  } finally { await f.close(); }
});
