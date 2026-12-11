// Switch subscription: the logins an orchestrator (the canvas agent, a project's) can move its
// conversation to, the same rows in every menu that offers it. Each row names the login, how much
// of its subscription is left, and why it cannot take the conversation now when it cannot.
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { routedAccount, type AccountsView } from '../../../shared/account.ts';
import type { BackendChoice, BackendKey } from '../../../shared/agentConnection.ts';
import { usesAgentKey } from '../../../shared/agentConnection.ts';
import { subscriptionUsage } from '../../../shared/subscriptionUsage.ts';
import { agentBridge } from '../bridge.ts';
import { closeMenu, MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
import { ProviderDot } from '../creature/Creature.tsx';
import { leftPercent } from '../profile/format.ts';

/** What the menus last listed, so reopening one shows those rows at once while they are read again. */
let last: BackendChoice[] | null = null;

/** The backends, read when the menu around `root` opens (each needs a login check). */
export function useBackendChoices(root: RefObject<HTMLElement | null>) {
  const [rows, setRows] = useState<BackendChoice[] | null>(last);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const read = () => {
      Promise.resolve().then(() => agentBridge.backends()).then(r => { last = r; if (live) { setRows(r); setError(''); } },
        (err: unknown) => { if (live) setError(err instanceof Error ? err.message : String(err)); });
    };
    read();
    const menu = root.current?.closest<HTMLElement>('[popover]');
    const onToggle = (e: Event) => { if ((e as ToggleEvent).newState === 'open') read(); };
    menu?.addEventListener('toggle', onToggle);
    return () => { live = false; menu?.removeEventListener('toggle', onToggle); };
  }, [root]);
  return { rows, error };
}

/** "62% left" of the login's tightest window, when its subscription reports one. */
export function usageLeft(choice: BackendChoice, accounts: AccountsView | null | undefined, now: number): string | null {
  if (!accounts || usesAgentKey(choice.connection)) return null;
  const account = choice.agent ? routedAccount(accounts, accounts.adapterRoutes?.[choice.agent]) : accounts[choice.provider];
  if (!account) return null;
  const tightest = subscriptionUsage(account, null, now).rows
    .filter(r => !r.previous && r.used !== null).sort((a, b) => (b.used ?? 0) - (a.used ?? 0))[0];
  const left = leftPercent(tightest?.used ?? null);
  return left === null ? null : `${Math.round(left)}% left`;
}

/** One row per backend, in the Run picker's style: the checked one is where the conversation is. */
export function BackendRows({ rows, current, accounts, now, onPick, error }: {
  rows: BackendChoice[] | null; current?: BackendKey; accounts?: AccountsView | null; now: number; error?: string;
  onPick(choice: BackendChoice, row: HTMLButtonElement): void;
}) {
  if (!rows) return <p className="cs-menu-foot" role="status">{error || 'Checking subscriptions…'}</p>;
  if (!rows.length) return <p className="cs-menu-foot" role="status">{error || 'No other subscription is signed in.'}</p>;
  return <>{rows.map(c => {
    const here = c.key === current;
    // The row's name says the provider already: its address alone, then what is left, or why not.
    const address = c.account && c.account !== c.name ? c.account.replace(/^(?:Claude|Codex) · /, '') : null;
    const detail = [address, usageLeft(c, accounts, now), c.reason].filter(Boolean).join(' · ');
    return <button key={c.key} type="button" role="menuitemradio" aria-checked={here} className="cs-menu-item backend-choice"
      data-provider={c.provider} disabled={!!c.reason && !here} title={c.reason}
      onClick={e => { closeMenu(e.currentTarget); if (!here) onPick(c, e.currentTarget); }}>
      <ProviderDot provider={c.provider} />
      <span className="name">{c.name}{detail && <small>{detail}</small>}</span>
      {here && <span aria-label="Selected">✓</span>}
    </button>;
  })}</>;
}

/** A button that opens the switch menu by itself (the limit notice's "Switch subscription"). */
export function SwitchSubscriptionButton({ current, accounts, now, label = 'Switch subscription', onPick, className = 'btn' }: {
  current?: BackendKey; accounts?: AccountsView | null; now: number; label?: string; className?: string;
  onPick(choice: BackendChoice): void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const { rows, error } = useBackendChoices(root);
  return <>
    <button ref={trigger} type="button" className={className} aria-haspopup="menu" popoverTarget={id} onKeyDown={openMenuOnArrow}>{label}</button>
    <MenuSurface id={id} label="Continue on another subscription" className="cs-menu" anchorRef={trigger} filter={false}>
      <div ref={root} className="backend-picker">
        <p className="cs-menu-label">Continue on</p>
        <BackendRows rows={rows} current={current} accounts={accounts} now={now} error={error} onPick={c => onPick(c)} />
        <p className="cs-menu-empty">The conversation moves with it.</p>
      </div>
    </MenuSurface>
  </>;
}
