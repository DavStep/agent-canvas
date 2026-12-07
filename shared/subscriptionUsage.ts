// Both the daily report and Settings present independent, account-wide provider windows.
import type { ProviderAccount, UsageWindow } from './account.ts';
import { subscriptionReady } from './agentConnection.ts';

export const QUOTA_PROVIDERS = { claude: 'Claude', codex: 'Codex' } as const;
const dateTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const quotaTime = (at: number) => dateTime.format(at);

function quotaWindow(w: UsageWindow, now: number, stale: boolean) {
  const reset = w.resetsAt !== null && Number.isFinite(w.resetsAt) ? w.resetsAt : null;
  const used = w.usedPercent !== null && Number.isFinite(w.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 100 ? w.usedPercent : null;
  const previous = stale || (reset !== null && reset <= now);
  const value = used === null ? 'Not reported' : `${previous ? 'Previously ' : ''}${used}% used`;
  const timing = reset === null ? 'Reset time unavailable' : `${reset <= now ? 'Reset time passed' : 'Resets'} · ${quotaTime(reset)}`;
  return { label: w.label, used, value, timing, previous, reset };
}

export function subscriptionUsage(account: ProviderAccount | undefined, checkedAt: number | null, now: number, failed = false) {
  checkedAt = account?.checkedAt ?? checkedAt;
  const stale = failed || checkedAt === null || now - checkedAt >= 5 * 60_000;
  // Claude's fallback rate-limit events can outlive a sign-in change. They cannot establish
  // what the current subscription has used.
  const windows = account && subscriptionReady(account) && !account.windowsFromEvents ? account.windows : [];
  const rows = windows.map(w => quotaWindow(w, now, stale));
  let notice = '';
  if (!rows.length) {
    notice = account?.signedIn && !subscriptionReady(account) ? 'This connection uses no subscription.'
      : 'Subscription usage unavailable.';
  } else if (rows.some(r => r.previous)) notice = 'Refresh for current usage.';
  const tightest = rows.filter(r => !r.previous && r.used !== null)
    .sort((a, b) => (b.used ?? 0) - (a.used ?? 0))[0];
  const headline = tightest ? `${tightest.label} ${tightest.value}` : 'usage unavailable';
  const advice = account && tightest && (tightest.used ?? 0) >= 80 && tightest.reset !== null
    ? `For optional ${QUOTA_PROVIDERS[account.provider]} work under the ${tightest.label} limit, wait until ${quotaTime(tightest.reset)}.` : '';
  return { rows, notice, advice, headline };
}
