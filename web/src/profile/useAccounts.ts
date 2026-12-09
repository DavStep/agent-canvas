// Refresh the visible rail even when Settings has never opened. Main owns each login's deadline.
import { useCallback, useEffect, useRef, useState } from 'react';
import { accountKey, routedAccount, type AccountReadMode, type AccountsView, type ProviderAccount } from '../../../shared/account.ts';
import { profileBridge } from '../bridge.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { readSettings } from '../settings.ts';

export interface Accounts {
  accounts: AccountsView | null;
  loading: boolean;
  error: string | null;
  /** When the accounts shown were read (for the reset times' "now"). */
  readAt: number | null;
  refresh(): void;
  /** Signs a subscription login out through its provider; the cards and the rail let it go at once. */
  signOut(account: ProviderAccount): Promise<void>;
}

// Keep a known subscription identifiable during a failed read, only in the rail. Its old quota is cleared.
function railReading(previous: AccountsView | null, account: ProviderAccount): ProviderAccount {
  const last = routedAccount(previous, account);
  if (!account.unavailable || !last?.subscription) return account;
  return { ...last, signedIn: false, unavailable: true, windows: [], note: account.note, checkedAt: account.checkedAt };
}

function readFailed(previous: AccountsView | null): AccountsView | null {
  if (!previous) return null;
  const failed = (a: ProviderAccount): ProviderAccount => a.signedIn
    ? { ...a, signedIn: false, unavailable: true, windows: [], note: 'Could not verify this login.' } : a;
  return { ...previous, claude: failed(previous.claude), codex: failed(previous.codex), profiles: previous.profiles?.map(failed) };
}

function updateRailAccount(previous: AccountsView | null, account: ProviderAccount): AccountsView {
  const pending = (provider: ProviderAccount['provider']): ProviderAccount =>
    ({ provider, signedIn: false, unavailable: true, email: null, plan: null, windows: [], note: null });
  const view = previous ?? { claude: pending('claude'), codex: pending('codex') };
  account = railReading(previous, account);
  if (!account.profileId) return { ...view, [account.provider]: account };
  const profiles = [...view.profiles ?? []];
  const index = profiles.findIndex(p => p.provider === account.provider && p.profileId === account.profileId);
  if (index < 0) profiles.push(account);
  else profiles[index] = account;
  return { ...view, profiles };
}

export function useAccounts(profileOpen: boolean): Accounts & { railAccounts: AccountsView | null } {
  const [accounts, setAccounts] = useState<AccountsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  // Only the rail paints partial reads. Backend selection consumes a complete account inventory.
  const [railAccounts, setRailAccounts] = useState<AccountsView | null>(null);
  const active = useRef<string | null>(null);
  const request = useRef<(mode: AccountReadMode) => void>(() => {});
  const refresh = useCallback(() => request.current('manual'), []);

  useEffect(() => {
    let disposed = false, busy = false, nextRead = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const queued = new Set<AccountReadMode>();
    const lastEvent = new Map<AccountReadMode, number>();
    function check() {
      clearTimeout(timer);
      if (disposed || busy || document.hidden) return;
      const next = queued.has('manual') ? 'manual' : queued.values().next().value;
      if (next) {
        if (next === 'manual') queued.clear();
        else queued.delete(next);
        run(next);
      } else if (Date.now() >= nextRead) run('due');
      else timer = setTimeout(check, nextRead - Date.now());
    }
    function run(mode: AccountReadMode) {
      if (disposed) return;
      if (busy || document.hidden) {
        if (mode !== 'due') queued.add(mode);
        return;
      }
      clearTimeout(timer);
      busy = true;
      const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
      active.current = id;
      setLoading(true);
      profileBridge.accounts({ id, mode }).then(view => {
        if (active.current !== id) return;
        setAccounts(view);
        setRailAccounts(prev => ({ ...view, claude: railReading(prev, view.claude), codex: railReading(prev, view.codex),
          profiles: view.profiles?.map(a => railReading(prev, a)) }));
        setError(null);
        const times = [view.claude, view.codex, ...(view.profiles ?? [])].map(a => a.checkedAt ?? Date.now());
        setReadAt(Math.max(...times));
        nextRead = view.nextReadAt ?? Date.now() + 120_000;
      }, (err: unknown) => {
        if (active.current !== id) return;
        setAccounts(readFailed); setRailAccounts(readFailed); setReadAt(null); setError(errorText(err));
        nextRead = Date.now() + 30_000;
      }).finally(() => {
        if (disposed) return;
        active.current = null;
        busy = false;
        setLoading(false);
        check();
      });
    }
    request.current = run;
    const off = profileBridge.onChanged(notice => {
      if (notice && typeof notice === 'object' && 'id' in notice) {
        if (notice.id === active.current) {
          setRailAccounts(prev => updateRailAccount(prev, notice.account));
        }
        return;
      }
      if (notice === 'wake') { check(); return; }
      if (notice === 'claude' || notice === 'codex') {
        if (Date.now() - (lastEvent.get(notice) ?? -Infinity) < 30_000) return;
        lastEvent.set(notice, Date.now());
        run(notice);
      } else {
        active.current = null;
        nextRead = 0;
        run('manual');
      }
    });
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      disposed = true; active.current = null;
      request.current = () => {};
      clearTimeout(timer); off();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  useEffect(() => { if (profileOpen) refresh(); }, [profileOpen, refresh]);

  const signOut = async (account: ProviderAccount) => {
    const key = accountKey(account);
    const provider = account.provider;
    try {
      await (provider === 'claude' ? profileBridge.signOutClaude : profileBridge.signOutCodex)(account.profileId ?? 'native', key);
      active.current = null;
      const clear = (a: ProviderAccount): ProviderAccount => accountKey(a) !== key ? a : {
        provider, profile: a.profile, profileId: a.profileId, signedIn: false,
        email: null, plan: null, windows: [], note: null,
      };
      const signedOut = (view: AccountsView | null) => view && { ...view, [provider]: clear(view[provider]), profiles: view.profiles?.map(clear) };
      setAccounts(signedOut); setRailAccounts(signedOut);
    } finally {
      refresh();
      // Main drops an adapter it made for a signed-out profile.
      if (account.profileId) void readSettings(true).catch(() => {});
    }
  };
  return { accounts, railAccounts, loading, error, readAt, refresh, signOut };
}
