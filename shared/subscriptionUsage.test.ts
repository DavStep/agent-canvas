import { expect, it } from 'vitest';
import type { ProviderAccount } from './account.ts';
import { subscriptionUsage } from './subscriptionUsage.ts';

const now = Date.now();
const account: ProviderAccount = { provider: 'codex', signedIn: true, subscription: true, plan: 'pro', email: null, note: null,
  windows: [{ label: 'Weekly', usedPercent: 92.5, resetsAt: now + 3600000 }] };

it('never acts on expired windows, old reads, or a failed refresh', () => {
  for (const quota of [
    subscriptionUsage(account, now - 300000, now), subscriptionUsage(account, now, now, true),
    subscriptionUsage({ ...account, windows: [{ ...account.windows[0]!, resetsAt: now }] }, now, now),
  ]) {
    expect(quota.rows[0]?.value).toBe('Previously 92.5% used');
    expect(quota.notice).toContain('Refresh');
    expect(quota.advice).toBe('');
  }
});

it('withholds account-unverified fallback events, API-key usage, and signed-out readings', () => {
  for (const a of [{ ...account, windowsFromEvents: true }, { ...account, subscription: false }, { ...account, signedIn: false }, undefined]) {
    expect(subscriptionUsage(a, now, now).rows).toEqual([]);
  }
});
