// The top bar, one row: the planet (the app's mark), the counts and what waits on the owner, link
// state, the jump box, the zones menu and the view controls.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import type { PanZoom } from '../canvas/usePanZoom.ts';
import type { AccountsView } from '../../../shared/account.ts';
import type { ZoneLayout } from '../../../shared/types.ts';
import { Avatar } from '../profile/ProfilePage.tsx';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
import { NeedsChip, waitingState } from './NeedsYou.tsx';
import type { SessionView } from '../../../shared/types.ts';
import { JumpBox, type SearchHits, type ZoneGroup } from './JumpBox.tsx';
import type { BoardItem } from '../../../shared/boardItems.ts';
import type { NoteItem } from '../../../shared/boardNotes.ts';
import { titleOf } from '../briefing.ts';
import { zoneHue, ZoneMark } from './ZoneMark.tsx';
import { removeNote } from './Zone.tsx';
import { activeLimitLabel, type ActiveLimit } from '../../../shared/interruption.ts';
import type { AppUpdateState, UpdateBusy } from '../../../shared/appUpdate.ts';

export interface TopBarProps {
  projectIds?: ReadonlySet<string>;
  /** Images on the board, for search (by file name or caption), and the view travelling to one. */
  boardItems?: readonly BoardItem[];
  /** The owner's notes, for search (by what is written in them); picking one travels there as for an image. */
  notes?: readonly NoteItem[];
  onCentreItem?(id: string): void;
  /** False while a chat covers the canvas. */
  active?: boolean;
  /** Every session, null until the reader answers: the counts and the "need you" chip read them. */
  sessions: readonly SessionView[] | null;
  connected: boolean;
  /** Opens a waiting session's chat from the chip's list; focus returns to `trigger` on close. */
  onOpenWaiting(id: string, trigger: HTMLElement, keyboard: boolean): void;
  /** Zones on the canvas with their cards in canvas order, for the search box. */
  groups: ZoneGroup[];
  onJump(id: string): void;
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
  /** "Update ready": rebuilds, quits (busy sessions finish first), installs and reopens. */
  onUpdate?(): void;
  /** While the update waits for busy sessions: install at once, interrupting them. */
  onInstallNow?(): void;
  /** While the update waits: stop it, installing nothing. */
  onCancel?(): void;
}

/** The app's mark: the canvas agent's planet, ringed (agent/IdleGlobe.tsx), tinted by what waits
    (amber when something needs the owner, purple when there is something to look at, green when all of it is done) and turning faster while
    sessions work. The name lives in its label, not beside it. */
function Planet({ state, working }: { state: 'needs' | 'look' | 'done' | null; working: boolean }) {
  const kind = state ?? (working ? 'working' : 'idle');
  return (
    <span className="brand" role="img" aria-label="Agent canvas" title="Agent canvas" data-state={kind} data-testid="brand-planet">
      <span className="brand-planet"><IdleGlobe kind={kind} /></span>
    </span>
  );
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

  // A press anywhere outside the menu closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrap.current?.contains(e.target)) close(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  // Focus follows the menu's state: the first item on open, the field when naming, Cancel when confirming.
  useEffect(() => {
    if (!open) return;
    const target = panel.current?.querySelector<HTMLElement>(creating ? 'input' : confirming ? '.menu-confirm .cancel' : 'button');
    target?.focus();
  }, [open, creating, confirming]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    e.preventDefault();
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
        className={`tool${open ? ' is-open' : ''}`}
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        Zones
      </button>
      {open && (
        <div ref={panel} className="menu zones-menu" aria-label="Zones">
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
        </div>
      )}
    </div>
  );
}

const UPDATE_LOG = '~/Library/Logs/agent-canvas-update.log';
const BUSY_WORDS: Record<UpdateBusy['reason'], string> = { turn: 'working', approval: 'waiting for approval', question: 'asking you a question' };
const hidePanel = (el: HTMLElement) => el.closest<HTMLElement>('[popover]')?.hidePopover();

/** Shown only while there is something to update: the checkout changed, or an update runs. It
    never waits silently: on hold names the uncommitted files it waits for, and once built it names
    the busy sessions it waits for, with Install now (interrupts them) and Cancel. */
export function UpdateButton({ update, onUpdate, onInstallNow, onCancel }: {
  update?: AppUpdateState; onUpdate?(): void; onInstallNow?(): void; onCancel?(): void;
}) {
  if (!update || update.status === 'current' || !onUpdate) return null;
  if (update.status === 'updating' && update.phase === 'waiting') {
    const busy = update.busy ?? [];
    return (
      <>
        <button type="button" className="update-app is-waiting" data-testid="update-app" popoverTarget="update-panel"
          title="The new version is built. It installs once these sessions finish.">
          <i aria-hidden="true" />Update ready<span className="update-more"> · {busy.length === 0 ? 'installing' : `waiting for ${busy.length} busy ${busy.length === 1 ? 'session' : 'sessions'}`}</span>
        </button>
        <aside id="update-panel" popover="auto" className="update-panel" data-testid="update-panel" aria-label="Update ready">
          <h2>Update ready</h2>
          <p>{busy.length === 0 ? 'Nothing is busy: Agent canvas quits, installs it and reopens.'
            : `Agent canvas installs it and reopens once ${busy.length === 1 ? 'this session finishes' : `these ${busy.length} sessions finish`}.`}</p>
          {busy.length > 0 && (
            <ul data-testid="update-busy">
              {busy.map((b, i) => <li key={i}><strong>{b.title}</strong><span>{BUSY_WORDS[b.reason]}</span></li>)}
            </ul>
          )}
          <div className="update-actions">
            <button type="button" className="t-btn" data-testid="update-cancel" onClick={e => { hidePanel(e.currentTarget); onCancel?.(); }}>Cancel</button>
            <button type="button" className="t-btn is-primary" data-testid="update-install-now" onClick={e => { hidePanel(e.currentTarget); onInstallNow?.(); }}
              title={busy.length > 0 ? 'Quits now: the busy sessions are interrupted and pick up where they were after the restart' : undefined}>Install now</button>
          </div>
        </aside>
      </>
    );
  }
  if (update.status === 'updating') {
    const label = update.phase === 'installing' ? 'Installing…' : 'Building update…';
    return (
      <button type="button" className="update-app is-updating" data-testid="update-app" disabled
        title={update.phase === 'installing' ? 'Installing the new version; Agent canvas reopens in a moment.' : 'Building the new version while you work. Nothing quits until it is ready.'}>
        <i aria-hidden="true" />{label}
      </button>
    );
  }
  const held = update.held ?? [];
  if (held.length > 0) {
    return (
      <>
        <button type="button" className="update-app is-held" data-testid="update-app" popoverTarget="update-panel"
          title="An update is waiting for uncommitted changes in the checkout">
          <i aria-hidden="true" />Update<span className="update-more"> on hold</span>
        </button>
        <aside id="update-panel" popover="auto" className="update-panel" data-testid="update-panel" aria-label="Update on hold">
          <h2>Update on hold</h2>
          <p>{held.length === 1 ? 'A file the app is built from has' : `${held.length} files the app is built from have`} uncommitted changes, so a session may still be at work on them. The update builds once they are committed.</p>
          <ul className="update-files" data-testid="update-held">
            {held.slice(0, 8).map(f => <li key={f}><code>{f}</code></li>)}
            {held.length > 8 && <li className="more">and {held.length - 8} more</li>}
          </ul>
        </aside>
      </>
    );
  }
  const title = update.note ? `${update.note} Press to try again.`
    : update.failed ? `The last update did not finish (${UPDATE_LOG}). Press to try again.`
    : 'New work is on main that this app does not have yet. Builds it while you work, then installs it and reopens Agent canvas once busy sessions finish.';
  return (
    <button type="button" className={`update-app${update.failed ? ' is-failed' : ''}`} data-testid="update-app" onClick={onUpdate} title={title}>
      <i aria-hidden="true" />{update.failed ? 'Retry update' : 'Update ready'}
    </button>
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

export function TopBar(props: TopBarProps) {
  const { sessions, connected } = props;
  const total = sessions?.length ?? null;
  const working = sessions?.filter((s) => s.state === 'working').length ?? 0;
  const state = sessions && connected ? waitingState(sessions) : null;
  return (
    <header className="topbar">
      <Planet state={state} working={working > 0} />
      {total !== null && (
        <div className="counts">
          <span>{total} {total === 1 ? 'session' : 'sessions'}</span>
          <span className="sep">·</span>
          <button className="working-count" type="button" popoverTarget="running-sessions" disabled={!working} aria-label={`Show ${working} running sessions`}>{working} working</button>
          <aside id="running-sessions" popover="auto" className="running-sessions" aria-label="Running sessions">
            <h2>Running sessions</h2>
            {props.groups.flatMap(g => g.cards).filter(s => s.state === 'working').map(s =>
              <button type="button" key={s.id} onClick={e => { e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); props.onJump(s.id); }}>
                <strong>{titleOf(s)}</strong><span>{s.recentSteps?.findLast(t => t.status === 'running')?.label || s.activity || s.folder}</span>
              </button>)}
            {!working && <p>No running sessions</p>}
          </aside>
        </div>
      )}
      {sessions && connected && <NeedsChip sessions={sessions} now={props.now ?? Date.now()} onOpen={props.onOpenWaiting} />}
      {props.limit && (
        // Opens the session it holds, the soonest to reset first.
        <button type="button" className="limit-note" data-testid="limit-note" onClick={() => props.onJump(props.limit!.firstId)}
          title={`${props.limit.count === 1 ? 'A session is' : `${props.limit.count} sessions are`} waiting for a usage limit to reset`}>
          <i aria-hidden="true">!</i>{activeLimitLabel(props.limit, props.now ?? Date.now())}
        </button>
      )}
      {!connected && <span className="conn" role="status"><i />Reconnecting…</span>}
      <div className="tools">
        <UpdateButton update={props.update} onUpdate={props.onUpdate} onInstallNow={props.onInstallNow} onCancel={props.onCancel} />
        <JumpBox projectIds={props.projectIds} groups={props.groups} onPick={props.onJump} onPickZone={props.onCentreZone} onHits={props.onSearchHits} enabled={props.active ?? true}
          items={props.boardItems} notes={props.notes} onPickItem={props.onCentreItem} />
        <ZonesMenu
          zones={props.zones}
          removed={props.removedZones}
          onCentre={props.onCentreZone}
          onCreate={props.onCreateZone}
          onDelete={props.onDeleteZone}
          onRestore={props.onRestoreZone}
          onMarkAllSeen={props.onMarkAllSeen}
          onTidy={props.onTidy}
        />
        <button className="tool" type="button" onClick={props.onFit} aria-keyshortcuts="F" title="Fit all zones (F)">Fit</button>
        <ZoomButton view={props.view} onReset={props.onResetZoom} />
        <span className="tools-sep" aria-hidden="true" />
        <button className="tool new-session" type="button" onClick={props.onNewSession} aria-keyshortcuts="Meta+N" title="New session (⌘N)">
          <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
          New session<kbd>⌘N</kbd>
        </button>
        <Avatar accounts={props.accounts} onOpen={props.onProfile} />
      </div>
    </header>
  );
}
