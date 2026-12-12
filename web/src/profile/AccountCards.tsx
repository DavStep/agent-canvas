// Settings → Account: subscription cards, narrower API key cards, one Add menu for both, and a
// press-and-hold Remove whose fill shows how long is left to hold.
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import type { Provider } from '../../../shared/chat.ts';
import { signedOut, type ProviderAccount } from '../../../shared/account.ts';
import { closeMenu, MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { profileBridge } from '../bridge.ts';
import { readSettings, saveSettings } from '../settings.ts';

/** How long Remove has to be held. The fill runs for exactly this long. */
export const HOLD_MS = 1100;

export type AddKind = { kind: 'subscription' | 'key'; provider: Provider };

const PROVIDER: Record<Provider, string> = { claude: 'Claude', codex: 'Codex' };
/** What an API key is for, named by the company that bills it. */
export const KEY_NAME: Record<Provider, string> = { claude: 'Anthropic API', codex: 'OpenAI API' };
const BILLING: Record<Provider, { href: string; label: string }> = {
  claude: { href: 'https://platform.claude.com/settings/billing', label: 'Anthropic billing' },
  codex: { href: 'https://platform.openai.com/settings/organization/billing/credit-grants', label: 'OpenAI billing' },
};

/**
 * Remove by holding: pointer or Space/Enter. Letting go early drains the fill and nothing happens.
 * Holding the whole time runs `onHold`; the button then reads `busyLabel` until it settles.
 */
export function HoldButton({ label, busyLabel, onHold, disabled, describedBy, className = '' }: {
  label: string; busyLabel: string; onHold(): Promise<void>; disabled?: boolean; describedBy?: string; className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; window.clearTimeout(timer.current); }, []);
  const start = () => {
    if (disabled || busy || timer.current !== undefined) return;
    setHolding(true);
    timer.current = window.setTimeout(async () => {
      timer.current = undefined;
      setBusy(true);
      try { await onHold(); }
      finally { if (live.current) { setBusy(false); setHolding(false); } }
    }, HOLD_MS);
  };
  const stop = () => {
    if (timer.current === undefined) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  };
  const isKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  return (
    <button type="button" className={`hold-btn${holding ? ' is-holding' : ''}${busy ? ' is-busy' : ''} ${className}`}
      style={{ '--hold-ms': `${HOLD_MS}ms` } as CSSProperties}
      aria-label={label} aria-describedby={describedBy} aria-disabled={disabled || busy || undefined} aria-busy={busy || undefined}
      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => { if (e.button === 0) { e.currentTarget.setPointerCapture?.(e.pointerId); start(); } }}
      onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      onKeyDown={e => { if (isKey(e)) { e.preventDefault(); if (!e.repeat) start(); } }}
      onKeyUp={e => { if (isKey(e)) stop(); }}
      onBlur={stop} onContextMenu={e => e.preventDefault()}>
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{busy ? busyLabel : holding ? 'Keep holding…' : label}</span>
    </button>
  );
}

const PLUS = <svg className="i" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9" /></svg>;
const KEY_GLYPH = <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.5" cy="10.5" r="3" /><path d="M7.7 8.3 13.5 2.5M11.5 4.5l2 2M10 6l1.5 1.5" /></svg>;

function Mark({ provider, apiKey }: { provider: Provider; apiKey?: boolean }) {
  return <span className={`pf-mark is-${provider}${apiKey ? ' has-key' : ''}`} aria-hidden="true">{apiKey && <span className="pf-mark-key">{KEY_GLYPH}</span>}</span>;
}

/** The Add tile and its menu: the last box in the account grid, for a subscription login or an API key. */
export function AddMenu({ keys, onPick, buttonRef }: {
  keys: Partial<Record<Provider, boolean>>; onPick(kind: AddKind): void; buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const id = useId();
  const own = useRef<HTMLButtonElement>(null);
  const trigger = buttonRef ?? own;
  const [open, setOpen] = useState(false);
  const row = (kind: AddKind, label: string, detail: string) => (
    <button key={kind.kind + kind.provider} type="button" role="menuitem" className="dropdown-option pf-add-option" data-search={label}
      onClick={e => { closeMenu(e.currentTarget); onPick(kind); }}>
      <Mark provider={kind.provider} apiKey={kind.kind === 'key'} />
      <span className="pf-add-text"><span className="dropdown-value">{label}</span><small>{detail}</small></span>
    </button>
  );
  return <>
    <button ref={trigger} type="button" className={`pf-add${open ? ' is-open' : ''}`} popoverTarget={id} aria-haspopup="menu" aria-expanded={open} onKeyDown={openMenuOnArrow}>
      <span className="pf-add-plus" aria-hidden="true">{PLUS}</span>
      <span className="pf-add-label">Add account</span>
      <small className="pf-add-hint">Subscription or API key</small>
    </button>
    <MenuSurface id={id} anchorRef={trigger} label="Add an account or API key" className="pf-add-menu" filter={false} onToggle={e => setOpen(e.newState === 'open')}>
      <p className="pf-add-section" aria-hidden="true">Subscription</p>
      {row({ kind: 'subscription', provider: 'claude' }, 'Claude subscription', 'Sign in with Claude')}
      {row({ kind: 'subscription', provider: 'codex' }, 'Codex subscription', 'Sign in with ChatGPT')}
      <p className="pf-add-section" aria-hidden="true">API key</p>
      {row({ kind: 'key', provider: 'claude' }, `${KEY_NAME.claude} key`, keys.claude ? 'Replace the saved key' : 'Billed per token')}
      {row({ kind: 'key', provider: 'codex' }, `${KEY_NAME.codex} key`, keys.codex ? 'Replace the saved key' : 'Billed per token')}
    </MenuSurface>
  </>;
}

/** A saved API key: as wide as a subscription card, with a key on its portrait and masked dots. */
export function KeyCard({ provider, onRemoved, onReplace }: { provider: Provider; onRemoved(): void; onReplace(): void }) {
  const [error, setError] = useState('');
  const hint = useId();
  const name = `${PROVIDER[provider]} API key`;
  return (
    <section className={`pf-key is-${provider}`} aria-label={name}>
      <header className="pf-key-head">
        <Mark provider={provider} apiKey />
        <div className="pf-account-id">
          <div className="pf-account-name"><h3>{PROVIDER[provider]}</h3><span className="pf-plan is-key">API key</span></div>
          <p className="pf-email">{KEY_NAME[provider]}</p>
        </div>
      </header>
      <p className="pf-key-mask" aria-label="Key hidden">{KEY_GLYPH}<span aria-hidden="true">••••&#8202;••••&#8202;••••</span></p>
      <p className="pf-quiet" id={hint}>In macOS Keychain. Billed per token.</p>
      <div className="pf-key-links">
        <a className="pf-billing-link" href={BILLING[provider].href} target="_blank" rel="noreferrer">{BILLING[provider].label}</a>
        <button type="button" className="pf-text-btn" onClick={onReplace}>Replace</button>
      </div>
      <HoldButton label="Hold to remove" busyLabel="Removing…" describedBy={hint} onHold={async () => {
        setError('');
        try { await saveSettings({ agentKey: { provider, key: null } }); onRemoved(); }
        catch (e) { setError(errorText(e)); }
      }} />
      {error && <p role="alert" className="pf-error">{error}</p>}
    </section>
  );
}

/** Adding an API key: the key card's shape, with the key field in place of the dots. */
export function KeyDraft({ provider, replacing, onDone, onCancel }: { provider: Provider; replacing: boolean; onDone(): void; onCancel(): void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  const label = `${KEY_NAME[provider]} key`;
  return (
    <form className={`pf-key is-draft is-${provider}`} aria-label={`Add ${label}`} onSubmit={async e => {
      e.preventDefault();
      if (!key.trim() || busy) return;
      setBusy(true); setError('');
      try { await saveSettings({ agentKey: { provider, key: key.trim() } }); onDone(); }
      catch (err) { setError(errorText(err)); setBusy(false); }
    }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onCancel(); } }}>
      <header className="pf-key-head">
        <Mark provider={provider} apiKey />
        <div className="pf-account-id">
          <div className="pf-account-name"><h3>{PROVIDER[provider]}</h3><span className="pf-plan is-key">API key</span></div>
          <p className="pf-email">{replacing ? `Replace the ${KEY_NAME[provider]} key` : KEY_NAME[provider]}</p>
        </div>
      </header>
      <input ref={field} className="pf-input" aria-label={label} placeholder="Paste the key" type="password" autoComplete="off" spellCheck={false}
        value={key} onChange={e => setKey(e.target.value)} disabled={busy} />
      <p className="pf-quiet">Kept in macOS Keychain. Agent canvas never shows it again.</p>
      <div className="pf-draft-actions">
        <button type="button" className="t-btn outline" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="t-btn outline is-primary" disabled={busy || !key.trim()}>{busy ? 'Saving…' : 'Save key'}</button>
      </div>
      {error && <p role="alert" className="pf-error">{error}</p>}
    </form>
  );
}

/**
 * Adding a subscription: the default login when it is signed out, or a new named profile. The
 * provider's own sign-in opens in Terminal; Account reads again when the window comes back.
 */
export function SubscriptionDraft({ provider, defaultSignedIn, accounts, refresh, onCancel, onConnected }: {
  provider: Provider; defaultSignedIn: boolean; accounts: ProviderAccount[];
  refresh(): void; onCancel(): void; onConnected(label: string): void;
}) {
  const [target, setTarget] = useState<string>(defaultSignedIn ? 'profile' : 'default');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState<{ command: string; opened: boolean; name?: string; profileId?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const groupName = useId();
  useEffect(() => { first.current?.focus(); }, []);

  // Back from Terminal: read again, and once the login is there, the draft becomes its card.
  useEffect(() => {
    if (!waiting) return;
    const look = () => { if (!document.hidden) refresh(); };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look); };
  }, [waiting, refresh]);
  useEffect(() => {
    if (!waiting) return;
    const found = accounts.find(a => a.provider === provider && a.signedIn && a.profileId === waiting.profileId);
    if (found) onConnected(waiting.name ? `${PROVIDER[provider]} · ${waiting.name}` : PROVIDER[provider]);
  }, [accounts, waiting, provider, onConnected]);

  const begin = async () => {
    const profile = target === 'profile' ? name.trim() : undefined;
    if (target === 'profile' && !profile) { setError('Name the profile, for example Work.'); return; }
    setBusy(true); setError('');
    try {
      const existing = accounts.find(a => a.profileId === target && signedOut(a));
      if (target !== 'profile' && target !== 'default' && !existing) throw new Error('This profile changed. Select the login again.');
      const result = existing ? await profileBridge.connectSubscription(provider, undefined, existing.profileId)
        : await profileBridge.connectSubscription(provider, profile);
      setWaiting({ ...result, name: existing?.profile ?? profile });
      // A named profile came with its adapter: Settings → Agents and New session list it now.
      if (profile) void readSettings(true).catch(() => {});
    }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const title = `Connect a ${PROVIDER[provider]} subscription`;
  return (
    <section className={`pf-panel pf-draft is-${provider}`} aria-label={title}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onCancel(); } }}>
      <header className="pf-panel-head pf-account-head">
        <Mark provider={provider} />
        <div className="pf-account-id">
          <div className="pf-account-name"><h3>{PROVIDER[provider]}</h3><span className="pf-plan">Subscription</span></div>
          <p className="pf-email">{waiting ? 'Waiting for the sign-in in Terminal…' : provider === 'claude' ? 'Sign in with your Claude account' : 'Sign in with your ChatGPT account'}</p>
        </div>
      </header>
      {waiting ? (<>
        <p className="pf-note">{waiting.opened ? 'Terminal opened the sign-in. Finish it in the browser, then come back here.' : 'Run this in Terminal, finish the sign-in, then come back here.'}</p>
        <div className="pf-command">
          <code>{waiting.command}</code>
          <button type="button" className="pf-text-btn" onClick={() => { void navigator.clipboard?.writeText(waiting.command).then(() => setCopied(true)); }}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <div className="pf-draft-actions">
          <button type="button" className="t-btn outline" onClick={onCancel}>Close</button>
          <button type="button" className="t-btn outline is-primary" onClick={refresh}>Check now</button>
        </div>
      </>) : (<>
        <fieldset className="pf-draft-choice">
          <legend className="pf-quiet">Which login</legend>
          <label className={defaultSignedIn ? 'is-off' : ''}>
            <input ref={target === 'default' ? first : undefined} type="radio" name={groupName} checked={target === 'default'} disabled={defaultSignedIn}
              onChange={() => setTarget('default')} />
            <span>This Mac’s {PROVIDER[provider]} login{defaultSignedIn && <small> · already connected</small>}</span>
          </label>
          <label>
            <input type="radio" name={groupName} checked={target === 'profile'} onChange={() => setTarget('profile')} />
            <span>Another profile</span>
          </label>
          {accounts.filter(a => a.profileId && signedOut(a)).map(a => <label key={a.profileId}>
            <input type="radio" name={groupName} checked={target === a.profileId} onChange={() => setTarget(a.profileId!)} />
            <span>{a.profile} · Signed out</span>
          </label>)}
          {target === 'profile' && <input ref={first} className="pf-input" aria-label="Profile name" placeholder="Profile name, for example Work" maxLength={40}
            value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void begin(); } }} />}
        </fieldset>
        <p className="pf-quiet">{target === 'profile'
          ? `Agent canvas keeps the profile in its own folder and adds its ${provider === 'claude' ? 'Claude' : 'Codex'} adapter for you.`
          : `${PROVIDER[provider]}’s own sign-in opens in Terminal. Agent canvas never sees your password.`}</p>
        <div className="pf-draft-actions">
          <button type="button" className="t-btn outline" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="t-btn outline is-primary" onClick={begin} disabled={busy}>{busy ? 'Opening…' : 'Sign in in Terminal'}</button>
        </div>
      </>)}
      {error && <p role="alert" className="pf-error">{error}</p>}
    </section>
  );
}

/** The quiet line beside a subscription's Remove: what signing out also affects. */
export function signOutReach(account: ProviderAccount): ReactNode {
  if (account.profileId) return 'Signs this profile out. Its adapter is removed if Agent canvas added it.';
  return account.provider === 'claude' ? 'Signs Claude Code out on this Mac, with every adapter using this login.' : 'Signs Codex out on this Mac.';
}
