import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { interactiveAccounts } from '../electron/accounts.ts';
import { ACP_PRESETS } from '../shared/acp.ts';
import type { AccountReadRequest, ProviderAccount } from '../shared/account.ts';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1100, height: 700 } });

function login(provider: 'codex' | 'claude', plan: string, used: number): ProviderAccount {
  return { provider, plan, userId: plan, signedIn: true, subscription: true, email: null, note: null,
    windows: [{ label: 'Weekly', usedPercent: used, resetsAt: null }] };
}

async function clock(page: Page) {
  const at = Date.UTC(2026, 11, 1, 12);
  await page.clock.install({ time: new Date(at - 1000) });
  await page.clock.pauseAt(new Date(at));
  return at;
}

test('foreground rail replaces all three readings without a provider event or opening Settings', async ({ page }) => {
  const at = await clock(page);
  let used = 10, reads = 0;
  await page.exposeFunction('fixtureAccounts', () => {
    reads++;
    return { codex: login('codex', 'pro', used), claude: login('claude', 'max', used + 1),
      profiles: [{ ...login('claude', 'team', used + 2), profile: 'Studio', profileId: 'studio' }] };
  });
  await loadFixture(page, demoSnapshot(at));
  await page.goto('http://board.test/');
  const rail = page.locator('.navrail');
  await expect(rail.getByRole('button', { name: /Team.*88% left/ })).toBeVisible();
  used = 50;
  await page.clock.fastForward(120_001);
  await expect(rail.getByRole('button', { name: /Pro.*50% left/ })).toBeVisible({ timeout: 2000 });
  await expect(rail.getByRole('button', { name: /Max.*49% left/ })).toBeVisible();
  await expect(rail.getByRole('button', { name: /Team.*48% left/ })).toBeVisible();
  expect(reads).toBe(2);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
});

test('publishes each profile through the rail while a sibling is slow and syncs on wake', async ({ page }) => {
  let now = await clock(page);
  const dir = await mkdtemp(path.join(tmpdir(), 'auto-sync-'));
  let teamLimited = false;
  let used = 10, release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const measured = new Map<string, number>(), visible = new Map<string, number>();
  const calls = { pro: 0, max: 0, team: 0 };
  const read = (plan: keyof typeof calls) => {
    calls[plan]++;
    const usedByProfile = used - ({ pro: 8, max: 4, team: 0 }[plan]);
    const value = login(plan === 'pro' ? 'codex' : 'claude', plan, usedByProfile);
    if (plan === 'team' && teamLimited) return { ...value, windows: [], quotaReadFailed: true };
    measured.set(plan + (100 - usedByProfile), performance.now());
    return value;
  };
  const reader = interactiveAccounts({ claude: { account: async () => read('max') }, codex: { account: async () => read('pro') } },
    { agents: () => [{ ...ACP_PRESETS[1]!, name: 'Studio', env: { CLAUDE_CONFIG_DIR: dir } }],
      read: async () => { await hold; return read('team'); } }, 10_000, () => now);
  try {
    let lastId = '';
    await page.exposeFunction('fixtureAccounts', async (r: AccountReadRequest) => {
      lastId = r.id;
      const sent: Promise<unknown>[] = [];
      const view = await reader.read(r.mode, account => sent.push(page.evaluate(payload =>
        window.dispatchEvent(new CustomEvent('fixture-accounts-changed', { detail: payload })), { id: r.id, account })));
      await Promise.all(sent);
      return view;
    });
    await page.exposeFunction('railVisible', (keys: string[]) => {
      for (const key of keys) if (!visible.has(key)) visible.set(key, performance.now());
    });
    await loadFixture(page, demoSnapshot(now));
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        new MutationObserver(() => {
          const keys = Array.from(document.querySelectorAll('.usage-ring')).flatMap(r => {
            const m = r.getAttribute('aria-label')?.match(/limits · (\w+) · .*Weekly: (\d+)% left/);
            return m ? [m[1]!.toLowerCase() + m[2]!] : [];
          });
          if (keys.length) void (window as unknown as { railVisible(k: string[]): void }).railVisible(keys);
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-label'], childList: true });
      });
    });
    await page.goto('http://board.test/');
    const rail = page.locator('.navrail');
    const rings = rail.locator('.usage-ring');
    await expect(rings).toHaveCount(2);
    expect(calls.team).toBe(0);
    release();
    await expect(rings).toHaveCount(3);
    await expect.poll(() => visible.size).toBe(3);
    // The hidden document gets no timer reads. Simulate a ten-minute sleep, then resume and focus together.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    used = 60;
    now += 600_000;
    await page.clock.fastForward(600_000);
    expect(calls).toEqual({ pro: 1, max: 1, team: 1 });
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      window.dispatchEvent(new CustomEvent('fixture-accounts-changed', { detail: 'wake' }));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(rail.getByRole('button', { name: /Studio.*40% left/ })).toBeVisible();
    await expect.poll(() => visible.size).toBe(6);
    expect(calls).toEqual({ pro: 2, max: 2, team: 2 });
    const times = Object.fromEntries([...visible].map(([k, t]) => [k, Math.round(t - measured.get(k)!)]));
    console.log('Synthetic provider response to visible ring (ms)', times);
    expect(Math.max(...Object.values(times))).toBeLessThan(1500);
    if (process.env.AUTO_SYNC_SHOTS) {
      const toggle = rail.getByRole('button', { name: 'Toggle Sessions sidebar' });
      if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
      const studio = rail.getByRole('button', { name: /Studio.*40% left/ });
      await studio.hover();
      await expect(studio.locator('.quota-hint')).toBeVisible();
      await page.screenshot({ path: path.join(process.env.AUTO_SYNC_SHOTS, 'automatic-three-profiles.png'),
        clip: { x: 0, y: 360, width: 460, height: 340 }, animations: 'disabled' });
    }
    const olderRequest = lastId;
    teamLimited = true;
    used = 80;
    now += 120_001;
    await page.clock.fastForward(120_001);
    await expect(rail.getByRole('button', { name: /Pro.*28% left/ })).toBeVisible();
    await expect(rail.getByRole('button', { name: /Max.*24% left/ })).toBeVisible();
    await expect(rail.getByRole('button', { name: /Team.*Usage unavailable/ })).toBeVisible();
    expect(calls).toEqual({ pro: 3, max: 3, team: 3 });
    teamLimited = false;
    used = 100;
    now += 30_001;
    await page.clock.fastForward(30_001);
    await expect(rail.getByRole('button', { name: /Team.*0% left/ })).toBeVisible();
    expect(calls).toEqual({ pro: 3, max: 3, team: 4 });
    // A delayed message from before the failure cannot replace a newer value.
    const obsolete = { id: olderRequest, account: { ...login('codex', 'pro', 0), checkedAt: now } };
    await page.evaluate(detail => window.dispatchEvent(new CustomEvent('fixture-accounts-changed', { detail })), obsolete);
    await expect(rail.getByRole('button', { name: /Pro.*28% left/ })).toBeVisible();
    // Relaunch the renderer against the same main-process cache, first warm, then expired.
    await page.reload();
    await expect(rail.getByRole('button', { name: /Team.*0% left/ })).toBeVisible();
    expect(calls).toEqual({ pro: 3, max: 3, team: 4 });
    now += 600_000;
    used = 30;
    await page.clock.setSystemTime(new Date(now));
    await page.reload();
    await expect(rail.getByRole('button', { name: /Pro.*78% left/ })).toBeVisible();
    await expect(rail.getByRole('button', { name: /Max.*74% left/ })).toBeVisible();
    await expect(rail.getByRole('button', { name: /Team.*70% left/ })).toBeVisible();
    expect(calls).toEqual({ pro: 4, max: 4, team: 5 });
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  } finally { release(); await rm(dir, { recursive: true, force: true }); }
});
