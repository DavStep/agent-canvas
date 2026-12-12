import { MenuSurface, openMenuOnArrow } from './Dropdown.tsx';
import { ZonePicker } from './ZonePicker.tsx';
import { ZoneActionsHost, ZoneFocus } from '../canvas/zoneFocus.ts';
// Board chrome: window status, navigation, the Sessions sidebar and view controls.
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { PanZoom } from '../canvas/usePanZoom.ts';
import type { AccountsView } from '../../../shared/account.ts';
import type { ZoneLayout } from '../../../shared/types.ts';
import { SubscriptionRings } from '../profile/SubscriptionRings.tsx';
import { ZonePacking, type PackingMode } from '../canvas/zonePacking.ts';
import { CardIcon } from './CardIcon.tsx';
import { Avatar } from '../profile/ProfilePage.tsx';
import type { SessionView } from '../../../shared/types.ts';
import { JumpBox, type SearchHits, type ZoneGroup } from './JumpBox.tsx';
import type { BoardItem } from '../../../shared/boardItems.ts';
import type { NoteItem } from '../../../shared/boardNotes.ts';
import { needsCount, titleOf } from '../briefing.ts';
import { zoneHue, ZoneMark } from './ZoneMark.tsx';
import { removeNote } from './Zone.tsx';
import { activeLimitLabel, type ActiveLimit } from '../../../shared/interruption.ts';
import type { AppUpdateState } from '../../../shared/appUpdate.ts';
import { UpdateButton } from './UpdatePopover.tsx';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';
import { Roll } from '../micro/Roll.tsx';

export interface BoardShellProps {
  children: ReactNode;
  sidebar: ReactNode;
  activityLog: ReactNode;
  onBoard(): void;
  accountsReadAt: number | null;
  refreshAccounts(): void;
  projectIds?: ReadonlySet<string>;
  /** Images on the board, for search (by file name or caption), and the view travelling to one. */
  boardItems?: readonly BoardItem[];
  /** The owner's notes, for search (by what is written in them); picking one travels there as for an image. */
  notes?: readonly NoteItem[];
  onCentreItem?(id: string): void;
  /** False while a chat covers the canvas. */
  active?: boolean;
  /** Every session, null until the reader answers: the session summary reads them. */
  sessions: readonly SessionView[] | null;
  connected: boolean;
  /** Zones on the canvas with their cards in canvas order, for the search box. */
  groups: ZoneGroup[];
  onJump(id: string, trigger: HTMLElement, keyboard: boolean): void;
  /** What the search box finds, for the canvas to light up; null when nothing is typed. */
  onSearchHits?(hits: SearchHits | null): void;
  /** Zones on the canvas, for the zones menu. */
  zones: ZoneLayout[];
  /** Folder zones the owner removed that are off the canvas now: the menu can bring them back. */
  removedZones: ZoneLayout[];
  onCentreZone(id: string): void;
  onCreateZone(name: string): void;
  /** Deletes a custom zone, or takes a folder zone off the canvas. */
  onDeleteZone(id: string): void;
  onRestoreZone(id: string): void;
  archivedChats?: Record<string, string>;
  onRestoreChat(id: string): void;
  onMarkAllSeen(): void;
  /** Packs every zone into tidy rows (after the menu's confirm); an undo follows on the canvas. */
  onTidy(): void;
  /** Current zoom; the control shows it as a percentage and resets it to 100%. */
  view: PanZoom;
  onResetZoom(): void;
  onFit(): void;
  /** "+ New session" (⌘N). */
  onNewSession(): void;
  /** For the avatar's initial. */
  accounts: AccountsView | null;
  onProfile(): void;
  /** A usage limit holding sessions now ("Limit · resets 16:00"); null once it has reset. */
  limit?: ActiveLimit | null;
  now?: number;
  /** Whether the checkout this app is built from has changed (shared/appUpdate.ts). */
  update?: AppUpdateState;
  updateSessions?: readonly SessionView[];
  updateRuns?: readonly import('../../../shared/runs.ts').RunView[];
  /** "Update ready": rebuilds, quits (busy sessions finish first), installs and reopens. */
  onUpdate?(): void;
  /** While the update waits for busy sessions: install at once, interrupting them. */
  onInstallNow?(): void;
  /** While the update waits: stop it, installing nothing. */
  onCancel?(): void;
}

/**
 * Whether focus moving to `next` leaves the menu. Focus going nowhere does not count: the browser
 * reports that when a focused item is replaced (New zone becoming the name field) or the window
 * loses focus, and the menu stays open for both.
 */
export function focusLeaves(menu: { contains(node: Node | null): boolean } | null, next: EventTarget | null): boolean {
  return menu !== null && next !== null && !menu.contains(next as Node);
}

interface ZonesMenuProps {
  zones: ZoneLayout[];
  removed: ZoneLayout[];
  onCentre(id: string): void;
  onCreate(name: string): void;
  onDelete(id: string): void;
  onRestore(id: string): void;
  onMarkAllSeen(): void;
  onTidy(): void;
}

/** The menu's confirm for Tidy canvas; zone ids all carry a "folder:" or "custom:" prefix, so it never meets one. */
const TIDY = 'tidy';
export const TIDY_NOTE = 'Lines every zone up in rows, in the order they sit now. Cards stay in their zones. You can undo for 30 seconds.';

function ZonesMenu({ zones, removed, onCentre, onCreate, onDelete, onRestore, onMarkAllSeen, onTidy }: ZonesMenuProps) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const close = (refocus: boolean) => {
    setOpen(false);
    setCreating(false);
    setConfirming(null);
    if (refocus) button.current?.focus();
  };

  useLayoutEffect(() => {
    if (open && button.current) panel.current?.showPopover?.({ source: button.current });
  }, [open]);

  // Focus follows the menu's state: the first item on open, the field when naming, Cancel when confirming.
  useEffect(() => {
    if (!open) return;
    const target = panel.current?.querySelector<HTMLElement>(creating ? 'input' : confirming ? '.menu-confirm .cancel' : 'button');
    target?.focus();
  }, [open, creating, confirming]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    e.preventDefault(); e.stopPropagation();
    if (creating) setCreating(false);
    else if (confirming) setConfirming(null);
    else close(true);
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('name');
    if (typeof name !== 'string' || name.trim() === '') return;
    onCreate(name);
    close(true);
  };

  return (
    <div
      className="menu-wrap"
      ref={wrap}
      onKeyDown={onKeyDown}
      // Tabbing out of the menu closes it, as a press outside does.
      onBlur={(e) => { if (open && focusLeaves(wrap.current, e.relatedTarget)) close(false); }}
    >
      <button
        ref={button}
        title="Zones"
        className={`tool${open ? ' is-open' : ''}`}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog" style={{ anchorName: '--zones-manager' }} onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); }
        }}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <CardIcon name="zones" /><span className="sr-only">Zones</span>
      </button>
      {open && (
        <MenuSurface ref={panel} className="menu zones-menu" label="Zones" dialog style={{ positionAnchor: '--zones-manager' }}
          onToggle={e => { if (e.newState === 'closed') close(false); }}>
          {creating ? (
            <form className="menu-new" onSubmit={submit}>
              <input name="name" type="text" maxLength={60} placeholder="Zone name" aria-label="New zone name" autoComplete="off" spellCheck={false} />
              <button className="menu-btn" type="submit">Create</button>
            </form>
          ) : (
            <button className="menu-item" type="button" onClick={() => setCreating(true)}>New zone</button>
          )}
          <div className="menu-sep" role="separator" />
          <div className="menu-zones">
            {zones.map((z) => {
              const hue = { '--zone-hue': zoneHue(z) } as CSSProperties;
              if (confirming === z.id) {
                return (
                  <div className="menu-confirm" key={z.id} role="group" aria-label={`Remove ${z.name}`}>
                    <p>{removeNote(z, 'this menu')}</p>
                    <div>
                      <button className="menu-btn danger" type="button" onClick={() => { onDelete(z.id); setConfirming(null); }}>
                        {z.kind === 'custom' ? 'Delete' : 'Remove'}
                      </button>
                      <button className="menu-btn cancel" type="button" onClick={() => setConfirming(null)}>Cancel</button>
                    </div>
                  </div>
                );
              }
              return (
                <div className="menu-row" key={z.id} style={hue}>
                  <button className="menu-item" type="button" title={`Show ${z.name}`} onClick={() => { onCentre(z.id); close(false); }}>
                    <ZoneMark icon={z.icon} /><span className="name">{z.name}</span>
                  </button>
                  <button className="menu-item del" type="button" aria-label={`Remove ${z.name}`} title="Remove from the canvas"
                    onClick={() => setConfirming(z.id)}>Remove</button>
                </div>
              );
            })}
          </div>
          {removed.length > 0 && <>
            <div className="menu-sep" role="separator" />
            <p className="menu-label">Removed</p>
            <div className="menu-zones is-removed">
              {removed.map((z) => (
                <div className="menu-row is-removed" key={z.id} style={{ '--zone-hue': zoneHue(z) } as CSSProperties}>
                  <span className="menu-item is-static"><ZoneMark icon={z.icon} /><span className="name">{z.name}</span></span>
                  <button className="menu-item del restore" type="button" aria-label={`Show ${z.name}`} onClick={() => onRestore(z.id)}>Show</button>
                </div>
              ))}
            </div>
          </>}
          <div className="menu-sep" role="separator" />
          {confirming === TIDY ? (
            <div className="menu-confirm" role="group" aria-label="Tidy canvas">
              <p>{TIDY_NOTE}</p>
              <div>
                <button className="menu-btn" type="button" onClick={() => { onTidy(); close(true); }}>Tidy</button>
                <button className="menu-btn cancel" type="button" onClick={() => setConfirming(null)}>Cancel</button>
              </div>
            </div>
          ) : zones.length > 0 && (
            <button className="menu-item" type="button" onClick={() => setConfirming(TIDY)}>Tidy canvas</button>
          )}
          <button className="menu-item" type="button" onClick={() => { onMarkAllSeen(); close(true); }}>Mark all seen</button>
        </MenuSurface>
      )}
    </div>
  );
}

function ZoomButton({ view, onReset }: { view: PanZoom; onReset(): void }) {
  const button = useRef<HTMLButtonElement>(null);
  const percent = Math.round(view.transform.k * 100);
  useLayoutEffect(() => {
    const el = button.current;
    if (!el) return;
    let shown = el.textContent;
    return view.watch(({ k }) => {
      const next = `${Math.round(k * 100)}%`;
      if (next === shown) return;
      shown = next;
      el.textContent = next;
      el.setAttribute('aria-label', `Zoom ${next}, reset to 100%`);
    });
  }, [view.watch]);
  return (
    <button ref={button} className="tool mono" type="button" onClick={onReset} title="Reset zoom to 100%" aria-label={`Zoom ${percent}%, reset to 100%`}>
      {`${percent}%`}
    </button>
  );
}

/** A count in the top bar. Its plate is lit in its state's colour only when there is something to
    count; at zero the plate is unlit and the word stays muted. */
export function BoardTotal({ state, n, label }: { state: 'needs' | 'working'; n: number; label: string }) {
  return <span className={`board-total${n > 0 ? ' is-on' : ''}`}><MatrixGlyph state={state} quiet={n <= 0} />{n} {label}</span>;
}

export function BoardShell(props: BoardShellProps) {
  const { connected } = props;
  const focused = useContext(ZoneFocus)?.current;
  const sessions = useMemo(() => {
    if (!focused || !props.sessions) return props.sessions;
    const ids = new Set(focused.cards.map(s => s.id));
    return props.sessions.filter(s => ids.has(s.id));
  }, [focused, props.sessions]);
  const [compactActions, setCompactActions] = useState(false);
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const [packingMode, setPackingMode] = useState<PackingMode>('tidy');
  const [lastPacking, setLastPacking] = useState<PackingMode>('tidy');
  const packing = useMemo(() => ({ mode: packingMode, moved: setLastPacking,
    undoLabel: lastPacking === 'arrange' ? 'Zones arranged' : 'Canvas tidied' }), [packingMode, lastPacking]);
  const packZones = (mode: PackingMode) => {
    setPackingMode(mode);
    props.onTidy();
  };
  const archived = useMemo(() => Object.entries(props.archivedChats ?? {}), [props.archivedChats]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const total = sessions?.length ?? null;
  const needs = sessions ? needsCount(sessions) : 0;
  const working = sessions?.filter((s) => s.state === 'working').length ?? 0;
  // Auto follows the responsive navigation width. Explicit toggles take effect immediately.
  const [sidebar, setSidebar] = useState<'auto' | 'open' | 'closed'>('auto');
  const navigation = useRef<HTMLDivElement>(null);
  const [autoVisible, setAutoVisible] = useState(true);
  const sessionsVisible = sidebar === 'auto' ? autoVisible : sidebar === 'open';
  useLayoutEffect(() => {
    const pane = navigation.current;
    if (!pane || typeof ResizeObserver === 'undefined') return;
    const shell = pane.parentElement!;
    const sync = () => {
      setAutoVisible(getComputedStyle(pane).getPropertyValue('--sessions-open').trim() === '1');
      // Keep clear of the agent globe as well as the Sessions drawer and chat dock.
      setCompactActions(shell.clientWidth - pane.clientWidth < 360);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(pane);
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="board-shell" data-sidebar={sidebar}>
      <div ref={navigation} className="board-navigation" data-sessions-visible={sessionsVisible}>
        <div className="board-window-drag" aria-hidden="true" />
        <nav className="navrail" aria-label="Canvas navigation">
          <button className="sidebar-toggle" type="button" aria-label="Toggle Sessions sidebar" title="Toggle Sessions sidebar"
            aria-controls="board-sessions" aria-expanded={sessionsVisible} onClick={() => setSidebar(sessionsVisible ? 'closed' : 'open')}>
            <CardIcon name="sidebar" />
          </button>
          <button className="board-home" type="button" aria-label="Board" title="Board" onClick={props.onBoard}><CardIcon name="board" /></button>
          <JumpBox projectIds={props.projectIds} groups={focused ? [focused] : props.groups} onPick={props.onJump} onPickZone={props.onCentreZone} onHits={props.onSearchHits} enabled={props.active ?? true}
            items={focused ? props.boardItems?.filter(i => i.place.zone === focused.zone.id) : props.boardItems}
            notes={focused ? props.notes?.filter(n => n.place.zone === focused.zone.id) : props.notes} onPickItem={props.onCentreItem} />
          <ZonesMenu
            zones={props.zones}
            removed={props.removedZones}
            onCentre={props.onCentreZone}
            onCreate={props.onCreateZone}
            onDelete={props.onDeleteZone}
            onRestore={props.onRestoreZone}
            onMarkAllSeen={props.onMarkAllSeen}
            onTidy={() => packZones('tidy')}
          />
          {props.activityLog}
          <hr aria-hidden="true" />
          <button className="new-session" type="button" onClick={props.onNewSession} aria-keyshortcuts="Meta+N" title="New session (⌘N)">
            <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
            <span className="sr-only">New session</span>
          </button>
          <button type="button" className="board-more" popoverTarget="board-more" aria-haspopup="menu" onKeyDown={openMenuOnArrow} title="More board actions" aria-label="More board actions">
            <svg className="i" width="17" height="17" viewBox="0 0 16 16" aria-hidden="true">{[3,8,13].map(x => <circle key={x} cx={x} cy="8" r="1" />)}</svg>
          </button>
          <MenuSurface id="board-more" label="More board actions" className="board-more-menu">
            {archived.length > 0 && <details className="board-archive" onToggle={e => setArchiveOpen(e.currentTarget.open)}>
              <summary role="menuitem" className="menu-item"><CardIcon name="archive" />Archived chats ({archived.length})</summary>
              {archiveOpen && <div className="menu-zones">{archived.map(([id, title]) =>
                <div className="menu-row is-removed" key={id}>
                  <span className="menu-item is-static"><span className="name" title={title}>{title}</span></span>
                  <button role="menuitem" className="menu-item del restore" type="button" aria-label={`Restore ${title}`} onClick={() => props.onRestoreChat(id)}>Restore</button>
                </div>)}</div>}
            </details>}
            <button role="menuitem" className="menu-item" type="button" popoverTarget="board-more" popoverTargetAction="hide" onClick={props.onMarkAllSeen}>Mark all seen</button>
            <button role="menuitem" className="menu-item" type="button" popoverTarget="board-more" popoverTargetAction="hide" onClick={props.onProfile}>Settings</button>
          </MenuSurface>
          <div className="nav-accounts">
            <UpdateButton update={props.update} onUpdate={props.onUpdate} onInstallNow={props.onInstallNow} onCancel={props.onCancel}
              sessions={props.updateSessions} runs={props.updateRuns} onOpen={props.onJump} now={props.now} />
            <SubscriptionRings accounts={props.accounts} readAt={props.accountsReadAt} now={props.now ?? Date.now()} refresh={props.refreshAccounts} />
            <Avatar accounts={props.accounts} onOpen={props.onProfile} />
          </div>
        </nav>
        <div className="sessions-viewport">
          <aside id="board-sessions" className="board-sessions" inert={!sessionsVisible} aria-hidden={!sessionsVisible || undefined} aria-label="Session sidebar">
            <header className="sessions-summary">
              <h2>Sessions</h2>
              {total !== null && (
                <div className="counts">
                  <span>{total} {total === 1 ? 'session' : 'sessions'}</span>
                  <span className="sep">·</span>
                  <button className="working-count" type="button" popoverTarget="running-sessions" aria-haspopup="menu" onKeyDown={openMenuOnArrow} disabled={!working} aria-label={`Show ${working} running sessions`}>{working > 0 && <MatrixGlyph state="working" />}<Roll value={working} /> working</button>
                  <MenuSurface id="running-sessions" className="running-sessions" label="Running sessions">
                    <h2>Running sessions</h2>
                    {(focused ? focused.cards : props.groups.flatMap(g => g.cards)).filter(s => s.state === 'working').map(s =>
                      <button role="menuitem" type="button" key={s.id} onClick={e => { props.onJump(s.id, e.currentTarget, e.detail === 0); e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); }}>
                        <strong>{titleOf(s)}</strong><span>{s.recentSteps?.findLast(t => t.status === 'running')?.label || s.activity || s.folder}</span>
                      </button>)}
                    {!working && <p>No running sessions</p>}
                  </MenuSurface>
                </div>
              )}
              {props.limit && (
                // Opens the session it holds, the soonest to reset first.
                <button type="button" className="limit-note" data-testid="limit-note" onClick={e => props.onJump(props.limit!.firstId, e.currentTarget, e.detail === 0)}
                  title={`${props.limit.count === 1 ? 'A session is' : `${props.limit.count} sessions are`} waiting for a usage limit to reset`}>
                  <i aria-hidden="true">!</i>{activeLimitLabel(props.limit, props.now ?? Date.now())}
                </button>
              )}
              {!connected && <span className="conn" role="status"><i />Reconnecting…</span>}
            </header>
            {props.sidebar}
          </aside>
        </div>
      </div>
      <ZoneActionsHost.Provider value={actionsHost}>
        <ZonePacking.Provider value={packing}>{props.children}</ZonePacking.Provider>
      </ZoneActionsHost.Provider>
      <div className="board-overview" role="group" aria-label={focused ? `Board overview for ${focused.zone.name}` : "Board overview"}>
        <span className="board-breadcrumb"><button type="button" aria-label="Show all zones" onClick={props.onBoard}>Board</button> / <ZonePicker sessions={props.sessions ?? []} /></span>
        {sessions && <>
          <BoardTotal state="needs" n={needs} label="needs you" />
          <BoardTotal state="working" n={working} label="working" />
        </>}
        <button type="button" className="board-search" aria-label="Search" aria-keyshortcuts="Meta+K" onClick={() => navigation.current?.querySelector<HTMLButtonElement>('button.jump')?.click()}>
          <CardIcon name="search" /> <span className="board-search-label">Search</span> <kbd>⌘K</kbd>
        </button>
      </div>
      <div className="board-view-tools" aria-label="Canvas view">
        {focused && (compactActions ? <div key={focused.zone.id}>
          <button className="tool project-actions-more" type="button" popoverTarget="focused-zone-more"
            title="Project actions" aria-label={`Actions for ${focused.zone.name}`} onKeyDown={openMenuOnArrow}>
            <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">{[3, 8, 13].map(x => <circle key={x} cx={x} cy="8" r="1" fill="currentColor" />)}</svg>
          </button>
          <div id="focused-zone-more" popover="auto" className="dropdown-menu focused-actions-popover" role="group"
            aria-label={`Actions for ${focused.zone.name}`} onToggle={e => {
              if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus();
            }}>
            <div className="focused-zone-actions" ref={setActionsHost} />
          </div>
        </div> : <div className="focused-zone-actions" ref={setActionsHost} role="group" aria-label={`Actions for ${focused.zone.name}`} />)}
        {!focused && <button className="tool" type="button" onClick={() => packZones('arrange')} aria-label="Arrange zones" title="Arrange zones">
          <CardIcon name="board" />
        </button>}
        <button className="tool" type="button" onClick={props.onFit} aria-keyshortcuts="F" title={focused ? `Fit ${focused.zone.name} (F)` : "Fit all zones (F)"}>Fit</button>
        <ZoomButton view={props.view} onReset={props.onResetZoom} />
      </div>
    </div>
  );
}
