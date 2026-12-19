// Settings: a native modal <dialog>, mounted only while open, so the browser preview hides under it.
// Account opens first and shows subscription windows for each connected profile.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { accountKey, providerAccounts, signedOut, type AccountsView, type ProviderAccount } from '../../../shared/account.ts';
import type { Provider } from '../../../shared/chat.ts';
import { noteAppearances, type NoteAppearance } from '../notes/appearance.ts';
import { profileBridge } from '../bridge.ts';
import { setSnap, useSnap } from '../canvas/snap.ts';
import { FOLD_CHOICES, setSlotSettings, useSlotSettings } from '../canvas/slotSettings.ts';
import { QuotaDots } from './QuotaDots.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { Picker } from '../chat/Composer.tsx';
import { avatarInitial, leftPercent, planLabel, resetLabel, usageLine } from './format.ts';
import { RuntimeSettings, useRuntimeSettings } from './RuntimeSettings.tsx';
import { AcpSettings } from './AcpSettings.tsx';
import { ChatSettings } from './ChatSettings.tsx';
import { AgentSettings } from './AgentSettings.tsx';
import { VoiceSettings } from './VoiceSettings.tsx';
import { ModelSettings } from './ModelSettings.tsx';
import { LocalActivity } from './LocalActivity.tsx';
import { quotaTime, subscriptionUsage } from '../../../shared/subscriptionUsage.ts';
import { KnowledgeSettings } from '../knowledge/KnowledgeSettings.tsx';
import { WorkflowsSettings } from '../workflows/WorkflowsSettings.tsx';
import { RoutinesSettings } from '../schedule/RoutinesSettings.tsx';
import { Group, Row, Switch } from './rows.tsx';
import { HatchRule } from '../micro/HatchRule.tsx';
import type { Accounts } from './useAccounts.ts';
import { useClosing } from '../useClosing.ts';
import { DefaultPermissionsPicker } from '../safety/PermissionsPicker.tsx';
import { saveSettings, useSettings } from '../settings.ts';
import { AddMenu, HoldButton, KeyCard, KeyDraft, signOutReach, SubscriptionDraft, type AddKind } from './AccountCards.tsx';
import type { AppUpdateState } from '../../../shared/appUpdate.ts';

const NAME: Record<Provider, string> = { claude: 'Claude', codex: 'Codex' };
/** How to sign in with the provider's own tool; the app never handles a login. */
export const SIGN_IN: Record<Provider, string> = { claude: 'Run `claude`, then `/login`', codex: 'Run `codex login`' };

/** Text with `code` spans, as the engines write their notes. */
function withCode(text: string): ReactNode[] {
  return text.split('`').map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part));
}

/** The circle in the top bar: the account's initial, or a neutral person glyph. */
export function Avatar({ accounts, onOpen }: { accounts: AccountsView | null; onOpen(): void }) {
  const initial = avatarInitial(accounts);
  return (
    <button type="button" className="avatar" aria-label="Profile and usage" title="Profile and usage" onClick={onOpen}>
      <span>
        {initial ?? (
          <svg className="i" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="5" r="2.5" /><path d="M2.5 12.5c.6-2.3 2.4-3.5 4.5-3.5s3.9 1.2 4.5 3.5" /></svg>
        )}
      </span>
      <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>
    </button>
  );
}

function Panel({ account, now, readAt, signOut }: {
  account: ProviderAccount; now: number; readAt: number | null; signOut(): Promise<void>;
}) {
  const [failure, setFailure] = useState('');
  const reach = useId();
  const submit = async () => {
    setFailure('');
    try { await signOut(); }
    catch (err) { setFailure(errorText(err)); }
  };
  const plan = planLabel(account.plan === 'unknown' ? null : account.plan);
  const quota = subscriptionUsage(account, readAt, now);
  const identity = account.email ?? account.profile;
  const name = NAME[account.provider];
  // Signed in with an API key through the CLI: drawn as a key card is, narrow and with the key.
  const api = account.signedIn && account.subscription === false;
  const signIn = SIGN_IN[account.provider];
  // The engines' signed-out notes usually say how already; otherwise the instructions follow.
  const saysHow = account.note !== null && account.note.replace(/`/g, '').includes(signIn.replace(/`/g, '').replace(/^Run /, ''));
  return (
    <section className={`pf-panel is-${account.provider}${account.signedIn ? '' : ' is-out'}${api ? ' is-api' : ''}`} aria-label={account.profile ? [name, account.profile, account.email].filter(Boolean).join(' · ') : name}>
      <header className="pf-panel-head pf-account-head">
        <i className={`pf-mark${api ? ' has-key' : ''}`} aria-hidden="true">{api && <span className="pf-mark-key"><svg className="i" viewBox="0 0 16 16"><circle cx="5.5" cy="10.5" r="3" /><path d="M7.7 8.3 13.5 2.5M11.5 4.5l2 2M10 6l1.5 1.5" /></svg></span>}</i>
        <div className="pf-account-id">
          <div className="pf-account-name">
            <h3>{name}</h3>
            <span className={`pf-plan${account.signedIn && plan ? '' : ' is-out'}`}>{account.signedIn ? plan ?? 'Plan not reported' : account.unavailable ? 'Unavailable' : 'Signed out'}</span>
          </div>
          {account.signedIn && <p className="pf-email">{account.email ?? 'Email not reported'}</p>}
          {account.organization && <p className="pf-account-context">{account.provider === 'codex' ? 'Workspace' : 'Organization'} · {account.organization}</p>}
          <p className="pf-account-context">{account.profile ? `Profile · ${account.profile}` : 'This Mac’s login'}</p>
        </div>
      </header>
      {account.signedIn ? (<>
        {quota.rows.length > 0 ? (
          <ul className="pf-windows" aria-label={`${name} usage`}>
            {quota.rows.map((w, i) => {
              const left = w.previous ? null : leftPercent(w.used);
              return <li key={`${w.label}-${i}`} className="pf-window">
                <span className="pf-window-label">{w.label}</span>
                {left !== null && <QuotaDots left={left} label={`${name} ${identity ?? ''} ${w.label} remaining`} description={usageLine({ label: w.label, usedPercent: w.used, resetsAt: w.reset }, now)} />}
                <span className="pf-window-text">{w.previous ? 'Refresh usage' : left === null ? 'Not reported' : `${left}% left`}</span>
                <p className="pf-window-reset">{w.previous && w.used !== null && `Previously ${leftPercent(w.used)}% left · `}
                  {w.reset === null ? 'Reset time unavailable' : w.reset <= now ? 'Reset time passed' : `Resets ${resetLabel(w.reset, now)}`}</p>
              </li>;
            })}
          </ul>
        ) : <p className="pf-quiet">{account.subscription === false ? quota.notice : account.quotaReadFailed ? 'Usage unavailable' : 'Usage not reported'}</p>}
        {quota.advice && <p className="pf-quiet">{quota.advice}</p>}
        {account.provider === 'codex' && <div className="pf-window-row">
          <span className="pf-window-label">Available resets</span>
          <span className="pf-window-text">{account.availableResets ?? 'Not reported'}</span>
        </div>}
        {account.note !== null && <p className="pf-quiet">{withCode(account.note)}</p>}
        {account.subscription && <span className="pf-grow" aria-hidden="true" />}
        {account.subscription && <div className="pf-remove-row">
          <p className="pf-quiet" id={reach}>{signOutReach(account)}</p>
          <HoldButton label="Hold to sign out" busyLabel="Signing out…" describedBy={reach} onHold={submit} />
        </div>}
        {failure && <p role="alert" className="pf-error">{failure}</p>}
      </>) : (<>
        {account.note !== null && <p className="pf-note">{withCode(account.note)}</p>}
        {!saysHow && !account.profile && !account.unavailable && <p className="pf-how">{withCode(`${signIn} in a terminal.`)}</p>}
      </>)}
    </section>
  );
}

function LoginSwitch() {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    profileBridge.getSettings().then((s) => setOn(s.openAtLogin), (err: unknown) => setError(errorText(err)));
  }, []);
  const toggle = () => {
    if (on === null) return;
    const next = !on;
    setOn(next);
    setError(null);
    profileBridge.setSettings({ openAtLogin: next })
      .then(() => profileBridge.getSettings())
      .then((s) => setOn(s.openAtLogin), (err: unknown) => { setOn(!next); setError(errorText(err)); });
  };
  return (
    <Row id="pf-login" name="Open at login" hint={error ?? 'Start Agent canvas when you log in to this Mac.'}>
      <Switch labelledBy="pf-login" on={on ?? false} disabled={on === null} onChange={toggle} />
    </Row>
  );
}

/** "Animate Dock icon": the planet in the Dock turns while the app runs (electron/dockIcon.ts). Off,
    it holds still, and only its colour shows the canvas's state. */
function DockIconSwitch() {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    profileBridge.getSettings().then((s) => setOn(s.animateDockIcon ?? true), (err: unknown) => setError(errorText(err)));
  }, []);
  const toggle = () => {
    if (on === null) return;
    const next = !on;
    setOn(next);
    setError(null);
    profileBridge.setSettings({ animateDockIcon: next }).catch((err: unknown) => { setOn(!next); setError(errorText(err)); });
  };
  return (
    <Row id="pf-dock-icon" name="Animate Dock icon" hint={error ?? 'Rotate the Dock planet. Its color shows session status even when the planet is still.'}>
      <Switch labelledBy="pf-dock-icon" on={on ?? true} disabled={on === null} onChange={toggle} />
    </Row>
  );
}

function DefaultPermissionsSetting() {
  const settings = useSettings();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <Row name="Default permissions for new chats"
    hint={error ?? 'Applies to chats you start across all projects and profiles. You can change permissions before starting a chat.'}>
    <DefaultPermissionsPicker value={settings?.newChatSafety} disabled={!settings || saving}
      onChange={newChatSafety => {
        setError(null);
        setSaving(true);
        saveSettings({ newChatSafety }).catch(err => setError(errorText(err))).finally(() => setSaving(false));
      }} />
  </Row>;
}

const LIMIT_RESET = [{ id: 'ask', label: 'Ask' }, { id: 'continue', label: 'Continue cut-off sessions automatically' }];

/** "When a limit resets": Ask (the default: a notification, Continue in each chat), or continue
    the sessions it cut off, as many at a time as each project's max running allows. */
function LimitResetSetting() {
  const [choice, setChoice] = useState<'ask' | 'continue' | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    profileBridge.getSettings().then((s) => setChoice(s.limitReset ?? 'ask'), (err: unknown) => setError(errorText(err)));
  }, []);
  const choose = (next: 'ask' | 'continue') => {
    const before = choice;
    setChoice(next);
    setError(null);
    profileBridge.setSettings({ limitReset: next })
      .then(() => profileBridge.getSettings())
      .then((s) => setChoice(s.limitReset ?? 'ask'), (err: unknown) => { setChoice(before); setError(errorText(err)); });
  };
  return (
    <Row id="pf-limit-reset" name="When a limit resets"
      hint={error ?? 'Choose how interrupted sessions resume. Automatic resumes respect each project’s session limit.'}>
      <Picker label="When a limit resets" value={choice ?? 'ask'} disabled={choice === null} push options={LIMIT_RESET}
        onChange={(id) => choose(id === 'continue' ? 'continue' : 'ask')} />
    </Row>
  );
}

function SnapSwitch() {
  const on = useSnap();
  return (
    <Row id="pf-snap" name="Snap to grid" hint="Dragged zones move in grid steps, their corner between four dots.">
      <Switch labelledBy="pf-snap" on={on} onChange={setSnap} />
    </Row>
  );
}

const foldLabel = (h: number | null): string => h === null ? 'Never' : h < 48 ? `After ${h} hours` : `After ${h / 24} days`;

/** How the canvas keeps its cards: they never re-sort while the owner looks (web/src/canvas/cardSlots.ts). */
function CardOrderSettings() {
  const { autoTidy, foldAfterHours, hideFinishedInfra } = useSlotSettings();
  const choices = FOLD_CHOICES.includes(foldAfterHours) ? FOLD_CHOICES : [...FOLD_CHOICES, foldAfterHours];
  return (<>
    <Row id="pf-autotidy" name="Tidy zones while away" hint="While you’re away, group linked chats and sort the rest by recent activity.">
      <Switch labelledBy="pf-autotidy" on={autoTidy} onChange={(on) => setSlotSettings({ autoTidy: on })} />
    </Row>
    <Row id="pf-finished-infra" name="Hide finished infra tasks" hint="Fold successful command tasks into a row in their zone after you’ve seen the result.">
      <Switch labelledBy="pf-finished-infra" on={hideFinishedInfra} onChange={on => setSlotSettings({ hideFinishedInfra: on })} />
    </Row>
    <Row id="pf-fold" name="Fold idle sessions into Earlier" hint="Idle sessions untouched this long fold at the end of their zone, on start or while you are away.">
      <Picker label="Fold idle sessions into Earlier" value={foldAfterHours === null ? '' : String(foldAfterHours)} disabled={false} push
        options={choices.map((h) => ({ id: h === null ? '' : String(h), label: foldLabel(h) }))}
        onChange={(id) => setSlotSettings({ foldAfterHours: id === '' ? null : Number(id) })} />
    </Row>
  </>);
}

function NoteAppearanceSetting({ value, onChange }: { value: NoteAppearance; onChange(value: NoteAppearance): void }) {
  return (
    <div className="pf-setting pf-appearance">
      <div className="pf-setting-text">
        <span className="pf-setting-name" id="pf-appearance">Note appearance</span>
        <span className="pf-quiet" id="pf-appearance-help">Applies to board notes and open threads.</span>
      </div>
      <span className="ns-seg" role="radiogroup" aria-labelledby="pf-appearance" aria-describedby="pf-appearance-help">
        {(Object.keys(noteAppearances) as NoteAppearance[]).map((v) => (
          <label key={v} className={`ns-seg-btn${v === value ? ' is-on' : ''}`}>
            <input type="radio" name="note-appearance" value={v} checked={value === v} onChange={() => onChange(v)} />
            <span className={`pf-note-swatch is-${v}`} aria-hidden="true" />
            {noteAppearances[v]}
          </label>
        ))}
      </span>
    </div>
  );
}

function GlassZonesSwitch({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {
  return (
    <div className="pf-setting">
      <div className="pf-setting-text">
        <span className="pf-setting-name" id="pf-glass-zones">Glass zone backgrounds</span>
        <span className="pf-quiet" id="pf-glass-zones-help">Translucent board and cards with softly lit edges. Each zone carries its project color.</span>
      </div>
      <button type="button" role="switch" className={`pf-switch${on ? ' is-on' : ''}`}
        aria-checked={on} aria-labelledby="pf-glass-zones" aria-describedby="pf-glass-zones-help" onClick={() => onChange(!on)}>
        <i />
      </button>
    </div>
  );
}

/** The sidebar's sections, in order; Account opens first. */
export const SECTIONS = [
  { id: 'account', label: 'Account' },
  { id: 'agents', label: 'Agents' },
  { id: 'models', label: 'Models' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'workflows', label: 'Workflows' },
  { id: 'routines', label: 'Routines' },
  { id: 'canvas', label: 'Canvas' },
  { id: 'general', label: 'General' },
] as const;
export type SectionId = typeof SECTIONS[number]['id'];

/** Small line glyphs for the sidebar, drawn as the app's other 16px icons. */
const ICONS: Record<SectionId, ReactNode> = {
  account: <><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.7-2.5 2.7-3.8 5-3.8s4.3 1.3 5 3.8" /></>,
  agents: <><rect x="3" y="4.5" width="10" height="8" rx="2" /><path d="M8 2.5v2M6 8.5v.5M10 8.5v.5" /></>,
  models: <><path d="M8 2.5 13 5v6l-5 2.5L3 11V5z" /><path d="M3 5l5 2.5L13 5M8 7.5v6" /></>,
  knowledge: <><path d="M3 3.5h3.5A1.5 1.5 0 0 1 8 5v8a1.5 1.5 0 0 0-1.5-1.5H3zM13 3.5H9.5A1.5 1.5 0 0 0 8 5v8a1.5 1.5 0 0 1 1.5-1.5H13z" /></>,
  workflows: <><rect x="2" y="5.5" width="4" height="5" rx="1" /><rect x="10" y="5.5" width="4" height="5" rx="1" /><path d="M6 8h4" /></>,
  routines: <><circle cx="8" cy="9" r="5" /><path d="M8 6.5V9l1.8 1.2M3 3.5 4.6 2M13 3.5 11.4 2" /></>,
  canvas: <><rect x="2.5" y="3" width="5" height="4.5" rx="1" /><rect x="8.5" y="3" width="5" height="7" rx="1" /><rect x="2.5" y="8.5" width="5" height="4.5" rx="1" /></>,
  general: <><path d="M3 5h10M3 11h10" /><circle cx="6" cy="5" r="1.5" /><circle cx="10" cy="11" r="1.5" /></>,
};

export interface ProfilePageProps {
  onPermissions(): void;
  data: Accounts;
  noteAppearance: NoteAppearance;
  onNoteAppearanceChange(value: NoteAppearance): void;
  glassZones: boolean;
  onGlassZonesChange(on: boolean): void;
  onClose(): void;
  /** Local history's costliest turns: whether a chat is a card, and opening it (the page closes first). */
  canOpenChat?(sessionId: string): boolean;
  onOpenChat?(sessionId: string): void;
  /** The section shown first; Account when not given. */
  initialSection?: SectionId | 'usage';
  /** The installed app's version, shown at the foot of the sidebar; absent when not known. */
  version?: string;
  /** The rail's update state: the foot offers Update while there is one. */
  update?: AppUpdateState;
  /** Closes Settings and opens the rail's update panel (what it brings, what holds it). */
  onShowUpdate?(): void;
}

/** The foot of the sidebar: the app's version, and Update while dev has one the app lacks. */
export function VersionFoot({ version, update, onShowUpdate }: Pick<ProfilePageProps, 'version' | 'update' | 'onShowUpdate'>) {
  const next = update?.notes?.next;
  const running = update?.status === 'updating' && update.phase !== 'waiting';
  const offer = !!onShowUpdate && !!update && update.status !== 'current' && !running;
  if (!version && !offer && !running) return null;
  const label = update?.status === 'updating' ? 'Install update' : next ? `Update to v${next.replace(/^v/i, '')}` : 'Update to the latest dev';
  return (
    <footer className="pf-version" data-testid="settings-version">
      <span className="pf-version-text">
        <span>Agent canvas</span>
        {version && <span className="pf-version-num">v{version.replace(/^v/i, '')}</span>}
      </span>
      {running ? <span className="pf-version-state" role="status">{update!.phase === 'installing' ? 'Installing…' : 'Updating…'}</span>
        : offer && <button type="button" className="t-btn outline pf-update" title={label} aria-label={label} onClick={onShowUpdate}>Update</button>}
    </footer>
  );
}

export function ProfilePage({ onPermissions, data, noteAppearance, onNoteAppearanceChange, glassZones, onGlassZonesChange,
  onClose: onClosed, canOpenChat, onOpenChat, initialSection = 'account', version, update, onShowUpdate }: ProfilePageProps) {
  const { closing, close: onClose } = useClosing(onClosed);
  const runtime = useRuntimeSettings();
  const dialog = useRef<HTMLDialogElement>(null);
  const [disconnected, setDisconnected] = useState<string>();
  const navRef = useRef<HTMLUListElement>(null);
  const [section, setSection] = useState<SectionId>(initialSection === 'usage' ? 'account' : initialSection);
  const { accounts, loading, error, readAt, refresh } = data;
  const settings = useSettings();
  const keys: Partial<Record<Provider, boolean>> = settings?.agentKeys ?? {};
  const [adding, setAdding] = useState<AddKind>();
  const addButton = useRef<HTMLButtonElement>(null);
  /** A card left (or a draft closed): focus goes back to Add, so the keyboard keeps its place. */
  const settle = useCallback((status?: string) => {
    setAdding(undefined);
    setDisconnected(status);
    requestAnimationFrame(() => addButton.current?.focus());
  }, []);
  const connected = useCallback((label: string) => settle(`Connected ${label}.`), [settle]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);
  const now = Date.now();
  const initial = avatarInitial(accounts);
  const visibleAccounts = accounts ? (['claude', 'codex'] as const).flatMap(provider =>
    providerAccounts(accounts, provider)).filter(a => !signedOut(a)) : [];

  const title = SECTIONS.find((s) => s.id === section)!.label;

  const navigateTo = (id: SectionId) => {
    setDisconnected(undefined);
    setAdding(undefined);
    setSection(id);
  };
  const add = (kind: AddKind) => { navigateTo('account'); setAdding(kind); };

  /** Up and Down (and Home, End) move through the sections and show each, as a sidebar does. */
  const onNavKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const at = SECTIONS.findIndex((s) => s.id === section);
    const to = e.key === 'ArrowDown' ? Math.min(SECTIONS.length - 1, at + 1) : e.key === 'ArrowUp' ? Math.max(0, at - 1)
      : e.key === 'Home' ? 0 : e.key === 'End' ? SECTIONS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    navigateTo(SECTIONS[to]!.id);
    navRef.current?.querySelectorAll<HTMLButtonElement>('button')[to]?.focus();
  };

  return (
    <dialog
      ref={dialog}
      className={`pf${closing ? ' is-closing' : ''}`}
      aria-labelledby="pf-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="pf-sheet pf-settings">
        <nav className="pf-nav" aria-label="Settings sections">
          <div className="pf-me">
            <span className="pf-avatar" aria-hidden="true">{initial ?? '·'}</span>
            <div className="pf-who">
              <h2 id="pf-title">Settings</h2>
              <span className="pf-quiet">Provider accounts</span>
            </div>
          </div>
          <ul ref={navRef} onKeyDown={onNavKey}>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <button type="button" className={`pf-nav-item${s.id === section ? ' is-on' : ''}`} aria-current={s.id === section ? 'page' : undefined}
                  tabIndex={s.id === section ? 0 : -1} onClick={() => navigateTo(s.id)}>
                  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">{ICONS[s.id]}</svg>
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
          <VersionFoot version={version} update={update} onShowUpdate={onShowUpdate && (() => { onShowUpdate(); onClose(); })} />
        </nav>
        <div className="pf-main">
          <button type="button" className="icon-btn pf-close" aria-label="Close" onClick={onClose}>
            <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
          </button>
          <div className="pf-body" key={section} data-section={section}>
            {section === 'knowledge' ? (
              <KnowledgeSettings canOpen={canOpenChat} onOpenChat={onOpenChat && ((id) => { onClose(); onOpenChat(id); })} />
            ) : section === 'workflows' ? (
              <WorkflowsSettings />
            ) : (<>
              <header className="pf-section-head">
                <h3 className="pf-section-title">{title}</h3>
                {section === 'account' && (
                  <span className="pf-head-actions">
                    <button type="button" className="icon-btn pf-refresh" onClick={refresh} disabled={loading}
                      aria-label={loading ? 'Refreshing…' : 'Refresh'} title={loading ? 'Refreshing…' : 'Refresh usage'}>
                      <svg className={`i${loading ? ' is-spinning' : ''}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.9h-2.9" /></svg>
                    </button>
                  </span>
                )}
              </header>
              {section === 'account' && (<>
                <p className="pf-quiet">Limits are shared across chats on each subscription. Each window resets independently.
                  {readAt !== null && ` Checked ${quotaTime(readAt)} local.`}</p>
                {error !== null && <p className="pf-error" role="alert">Could not read the accounts: {error}</p>}
                <p role="status" className="pf-quiet pf-account-status">{disconnected}</p>
                <div className="pf-panels pf-accounts">
                  {adding?.kind === 'subscription' && <SubscriptionDraft key={'s' + adding.provider} provider={adding.provider}
                    defaultSignedIn={!!accounts?.[adding.provider].signedIn} accounts={accounts ? providerAccounts(accounts, adding.provider) : []}
                    refresh={refresh} onCancel={() => settle()} onConnected={connected} />}
                  {visibleAccounts.map(a =>
                      <Panel key={accountKey(a)} account={a} now={now} readAt={readAt}
                        signOut={async () => {
                          await data.signOut(a);
                          settle(`Signed out of ${a.profile ?? `the default ${a.provider === 'claude' ? 'Claude' : 'Codex'} login`}.`);
                        }} />)}
                  {(['claude', 'codex'] as const).map(p => adding?.kind === 'key' && adding.provider === p
                    ? <KeyDraft key={'k' + p} provider={p} replacing={!!keys[p]} onCancel={() => settle()}
                        onDone={() => settle(`${keys[p] ? 'Replaced' : 'Saved'} the ${p === 'claude' ? 'Anthropic' : 'OpenAI'} API key.`)} />
                    : keys[p] && <KeyCard key={'k' + p} provider={p} onReplace={() => setAdding({ kind: 'key', provider: p })}
                        onRemoved={() => settle(`Removed the ${p === 'claude' ? 'Anthropic' : 'OpenAI'} API key.`)} />)}
                  <AddMenu keys={keys} onPick={setAdding} buttonRef={addButton} />
                </div>
                {!visibleAccounts.length && !keys.claude && !keys.codex && !adding && <p className="pf-quiet pf-accounts-empty">
                  {accounts || settings ? 'Nothing connected yet. Add a subscription or an API key to start.' : loading ? 'Reading the accounts…' : 'No accounts read yet.'}</p>}
                <HatchRule className="pf-account-divider" />
                <LocalActivity canOpen={canOpenChat} onOpenChat={onOpenChat && (id => { onClose(); onOpenChat(id); })} />
              </>)}
              {section === 'agents' && (<>
                <RuntimeSettings accounts={accounts} runtime={runtime} />
                <ChatSettings />
                <AgentSettings accounts={accounts} onAdd={add} />
                <AcpSettings accounts={accounts} />
              </>)}
              {section === 'models' && <ModelSettings />}
              {section === 'routines' && <RoutinesSettings canOpenChat={canOpenChat} onOpenChat={onOpenChat && ((id) => { onClose(); onOpenChat(id); })} />}
              {section === 'canvas' && (<>
                <Group title="Appearance">
                  <NoteAppearanceSetting value={noteAppearance} onChange={onNoteAppearanceChange} />
                  <GlassZonesSwitch on={glassZones} onChange={onGlassZonesChange} />
                </Group>
                <Group title="Layout and organization">
                  <SnapSwitch />
                  <CardOrderSettings />
                </Group>
              </>)}
              {section === 'general' && (<>
                <Group title="Startup and Dock">
                  <LoginSwitch />
                  <DockIconSwitch />
                </Group>
                <Group title="Sessions and permissions">
                  <DefaultPermissionsSetting />
                  <LimitResetSetting />
                  <Row name="Permissions" hint="Notification access and agent setup">
                    <button type="button" className="t-btn outline" onClick={onPermissions}>Review permissions</button>
                  </Row>
                </Group>
                <VoiceSettings />
              </>)}
            </>)}
          </div>
        </div>
      </div>
    </dialog>
  );
}
