import type { AccountsView, ProviderAccount, UsageWindow } from '../../../shared/account.ts';
import { barPercent, resetLabel } from './format.ts';
import codexMark from '../creature/sebastian-violet.png';
import claudeMark from '../creature/claude-dot.png';

// The artwork has asymmetric transparent padding. These offsets center its visible pixels
// in the 36-unit ring, as measured in the saved glass-board design.
const providers = [
  { id: 'codex', name: 'Codex', mark: codexMark, x: 8.031, y: 8.759 },
  { id: 'claude', name: 'Claude', mark: claudeMark, x: 7.975, y: 8.703 },
] as const;

function tightestWindow(account?: ProviderAccount): UsageWindow | undefined {
  let tightest: UsageWindow | undefined;
  if (account?.signedIn) {
    for (const window of account.windows) {
      if (window.usedPercent !== null && window.usedPercent > (tightest?.usedPercent ?? -1)) tightest = window;
    }
  }
  return tightest;
}

export function SubscriptionRings({ accounts, now, refresh }: { accounts: AccountsView | null; now: number; refresh(): void }) {
  return <>
    {providers.map(({ id, name, mark, x, y }) => {
      const window = tightestWindow(accounts?.[id]);
      const left = window ? 100 - Math.round(barPercent(window.usedPercent)) : null;
      const label = `${name} limits${left === null ? '' : `, ${window?.label}: ${left}% remaining`}`;
      return <button type="button" key={id} className="usage-ring" title={label} aria-label={label} popoverTarget="subscription-limits">
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14.5" />
          {left !== null && left > 0 && <circle className="remaining" cx="18" cy="18" r="14.5" pathLength="100" strokeDasharray={`${left} 100`} transform="rotate(-90 18 18)" />}
          <image href={mark} x={x} y={y} width="25.091" height="17.922" />
        </svg>
      </button>;
    })}
    <section className="quota-pop" id="subscription-limits" aria-label="Subscription limits" popover="auto"
      onBeforeToggle={e => { if (e.newState === 'open') refresh(); }}>
      <h2>Subscription limits</h2>
      {providers.map(({ id, name, mark }) => {
        const account = accounts?.[id];
        return <section key={id}><h3><img src={mark} alt="" />{name}</h3>
          {account?.signedIn && account.windows.length ? account.windows.map((w,i) => {
            const left = w.usedPercent === null ? null : 100 - Math.round(barPercent(w.usedPercent));
            return <div className="quota-window" key={i}>
              <div>{w.label}<strong>{left === null ? 'Not reported' : `${left}% left`}</strong></div>
              {left !== null && <meter min={0} max={100} value={left} aria-label={`${name} ${w.label} remaining`} />}
              {w.resetsAt !== null && <small>Resets {resetLabel(w.resetsAt, now)}</small>}
            </div>;
          }) : <small>{account && !account.signedIn ? 'Signed out' : 'Usage not reported'}</small>}
        </section>;
      })}
    </section>
  </>;
}
