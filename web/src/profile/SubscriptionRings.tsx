import { useId, useLayoutEffect, useRef, useState } from 'react';
import { accountKey, manageAccountKey, providerAccounts, type AccountsView, type ProviderAccount } from '../../../shared/account.ts';
import { subscriptionReady } from '../../../shared/agentConnection.ts';
import { subscriptionUsage } from '../../../shared/subscriptionUsage.ts';
import { QuotaDots } from './QuotaDots.tsx';
import { leftPercent, planLabel, resetLabel } from './format.ts';
import codexMark from '../creature/sebastian-violet.png';
import claudeMark from '../creature/claude-dot.png';

// Offsets center the visible pixels of the existing portraits in the 36-unit ring.
const artwork = {
  codex: { name: 'Codex', mark: codexMark, x: 8.031, y: 8.759 },
  claude: { name: 'Claude', mark: claudeMark, x: 7.975, y: 8.703 },
};
type Reading = { now: number; readAt: number | null; refresh(): void; manage(key: string): void };

function AccountRing({ account, now, readAt, refresh, manage }: Reading & { account: ProviderAccount }) {
  const id = useId();
  const { name, mark, x, y } = artwork[account.provider];
  const { rows } = subscriptionUsage(account, readAt, now);
  const tightest = rows.reduce<(typeof rows)[number] | undefined>((best, row) =>
    !row.previous && row.used !== null && row.used > (best?.used ?? -1) ? row : best, undefined);
  const left = leftPercent(tightest?.used ?? null);
  const plan = planLabel(account.plan === 'unknown' ? null : account.plan) ?? 'Plan not reported';
  const identity = [account.profile, account.email, account.organization].filter(Boolean).join(' · ') || 'Default login';
  const noReading = account.unavailable ? 'Login unavailable' : account.quotaReadFailed ? 'Usage unavailable' : 'Usage not reported';
  const reading = tightest ? `${tightest.label}: ${left}% left${tightest.reset === null ? '' : ` · resets ${resetLabel(tightest.reset, now)}`}`
    : rows.some(row => row.previous) ? 'Refresh usage' : noReading;
  const label = `${name} limits · ${plan} · ${identity} · ${reading}`;
  return <>
    <button type="button" className="usage-ring" aria-label={label} popoverTarget={id}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="14.5" strokeDasharray={left === null ? '2 2' : undefined} />
        {left !== null && left > 0 && <circle className="remaining" cx="18" cy="18" r="14.5" pathLength="100" strokeDasharray={`${left} 100`} transform="rotate(-90 18 18)" />}
        <image href={mark} x={x} y={y} width="25.091" height="17.922" />
      </svg>
      <span className="quota-hint" aria-hidden="true">{label}</span>
    </button>
    <section className="quota-pop" id={id} aria-label={`${name} subscription limits · ${identity}`} popover="auto"
      onBeforeToggle={e => { if (e.newState === 'open') refresh(); }}>
      <h2><img src={mark} alt="" />{name} · {plan}</h2>
      <p>{identity}</p>
      {rows.length ? rows.map((row, i) => {
        const remaining = row.previous ? null : leftPercent(row.used);
        return <div className="quota-window" key={`${row.label}-${i}`}>
          <div>{row.label}<strong>{row.previous ? 'Refresh usage' : remaining === null ? 'Not reported' : `${remaining}% left`}</strong></div>
          {remaining !== null && <QuotaDots left={remaining} label={`${name} ${row.label} remaining`} />}
          {row.reset !== null && <small>{row.reset <= now ? 'Reset time passed' : `Resets ${resetLabel(row.reset, now)}`}</small>}
        </div>;
      }) : <small>{noReading}</small>}
      <button type="button" className="pf-account-action" onClick={e => {
        e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
        manage(manageAccountKey(account));
      }}>Manage this profile</button>
    </section>
  </>;
}

export function SubscriptionRings({ accounts, ...reading }: Reading & { accounts: AccountsView | null }) {
  const connected = accounts ? (['codex', 'claude'] as const).flatMap(provider =>
    providerAccounts(accounts, provider).filter(a => subscriptionReady(a) || (a.unavailable && a.subscription))) : [];
  const stack = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const outer = stack.current, inner = list.current;
    if (!outer || !inner) return;
    const measure = () => setOverflow(inner.scrollHeight > outer.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [connected.length]);
  const page = (direction: number) => {
    const el = list.current;
    if (el) el.scrollBy({ top: direction * Math.max(36, el.clientHeight - 36) });
  };
  return connected.length > 0 && <div ref={stack} className="subscription-stack">
    <div ref={list} className="subscription-rings" role="group" aria-label="Connected subscriptions">
      {connected.map(account => <AccountRing key={accountKey(account)} account={account} {...reading} />)}
    </div>
    {overflow && <div className="quota-scroll">
      <button type="button" aria-label="Scroll subscriptions up" title="Scroll subscriptions up" onClick={() => page(-1)}>
        <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 8 4-4 4 4" /></svg>
      </button>
      <button type="button" aria-label="Scroll subscriptions down" title="Scroll subscriptions down" onClick={() => page(1)}>
        <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4 4 4 4-4" /></svg>
      </button>
    </div>}
  </div>;
}
