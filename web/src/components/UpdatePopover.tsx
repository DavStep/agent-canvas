// The rail's Update button and its popover. Pressing the button opens what the update brings (the
// changelog: main's commits this app lacks, by release), and under it what, if anything, holds the
// update: the sessions still working on the app (its checkout or a worktree), the files they have
// not committed yet, or the busy sessions an update that is built waits for. The actions follow:
// Update now; Update when they finish (queued); Install now and Cancel while it waits.
import { useId, type CSSProperties, type MouseEvent } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { inRoots, type AppUpdateState, type UpdateBusy, type UpdateNotes, type UpdateRelease } from '../../../shared/appUpdate.ts';
import { ago } from '../ago.ts';
import { titleOf } from '../briefing.ts';
import { updateApp } from '../bridge.ts';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { CardIcon } from './CardIcon.tsx';
// Spaces trim the display to a disc. Each remaining cell is an unlit or lit LED.
const updatePatterns = {
  download: ['  ...  ', ' ..#.. ', '...#...', '.#.#.#.', '..###..', ' ..#.. ', '  ...  '],
  clock:    ['  ...  ', ' .###. ', '.#.#.#.', '.#.###.', '.#...#.', ' .###. ', '  ...  '],
} as const;

function UpdateMatrix({ pattern }: { pattern: keyof typeof updatePatterns }) {
  const id = useId();
  const cells = updatePatterns[pattern].flatMap((row, y) =>
    [...row].flatMap((cell, x) => cell === ' ' ? [] : [{ x: 4 * x, y: 4 * y, lit: cell === '#' }]));
  return <svg className="update-matrix" data-pattern={pattern} viewBox="0 0 28 28" aria-hidden="true">
    <defs>
      <g id={id + '-cells'}>
        {cells.map(({ x, y }) => <circle key={y * 28 + x} cx={x + 2} cy={y + 2} r="1.15" />)}
      </g>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="28" height="28" style={{ maskType: 'alpha' }}>
        <use href={'#' + id + '-cells'} fill="white" stroke="white" strokeWidth=".7" />
      </mask>
      {pattern === 'download' && <filter id={id + '-fade'} x="-10%" y="-30%" width="120%" height="160%">
        <feGaussianBlur stdDeviation="0 1.15" />
      </filter>}
    </defs>
    {/* Fixed round apertures let the moving light fade from one row into the next. */}
    <use href={'#' + id + '-cells'} />
    <g mask={`url(#${id})`}>
      <g className="update-lights" filter={pattern === 'download' ? `url(#${id}-fade)` : undefined}>
        {cells.filter(cell => cell.lit).map(({ x, y }) => <rect key={y * 28 + x} x={x} y={y} width="4" height="4" />)}
      </g>
    </g>
  </svg>;
}

const UPDATE_LOG = '~/Library/Logs/agent-canvas-update.log';
const BUSY_WORDS: Record<UpdateBusy['reason'], string> = { turn: 'working', approval: 'waiting for approval', question: 'asking you a question' };
const hidePanel = (e: MouseEvent<HTMLElement>) => e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const baseName = (file: string) => file.slice(file.lastIndexOf('/') + 1);

/** The rail control's state, also exposed by its accessible name and tooltip. */
export type UpdateTone = 'ready' | 'held' | 'queued' | 'waiting' | 'failed' | 'building';

/** Sessions working on the app now: working, in its checkout or one of its worktrees. */
export function appSessions(sessions: readonly SessionView[], roots: readonly string[]): SessionView[] {
  if (roots.length === 0) return [];
  return sessions.filter(s => s.state === 'working' && inRoots(s.cwd, roots)).sort((a, b) => a.stateSince - b.stateSince);
}

/** Which uncommitted files each working session is editing, where its latest steps or activity
    name them (by file name); files no session names stay unattributed. */
export function attribute(held: readonly string[], working: readonly SessionView[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of held) {
    const name = baseName(file);
    const who = working.find(s => (s.recentSteps ?? []).some(t => t.kind === 'edit' && t.label.includes(name)) || (s.activity ?? '').includes(name));
    if (who) out.set(who.id, [...(out.get(who.id) ?? []), name]);
  }
  return out;
}

/** The popover's title: the next version when main has one, else main's unreleased work. */
export function updateTitle(notes: UpdateNotes | undefined): { title: string; from: string | null } {
  if (!notes) return { title: 'Update ready', from: null };
  return { title: notes.next ? `Update to ${notes.next}` : 'Update to the latest main', from: `from ${notes.installed}` };
}

function Changelog({ notes }: { notes?: UpdateNotes }) {
  const releases: UpdateRelease[] = notes?.releases ?? [];
  if (releases.length === 0) {
    return <p className="up-empty">New work is on main that this app does not have yet.</p>;
  }
  const grouped = releases.length > 1;
  return (
    <div className="up-log" data-testid="update-changelog">
      {releases.map(r => (
        <section key={r.version ?? 'unreleased'} aria-label={r.version ?? 'Not released yet'}>
          {grouped && <h3>{r.version ?? 'Not released yet'}</h3>}
          <ul>
            {r.changes.map((c, i) => (
              <li key={c.sha} data-kind={c.kind} style={{ '--i': Math.min(i, 8) } as CSSProperties}>
                <CardIcon name={c.kind === 'fix' ? 'fix' : 'feature'} />
                <span>{c.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function SessionRow({ s, files, state, now, onOpen }: {
  s: SessionView; files?: string[]; state: string; now: number; onOpen?(id: string, trigger: HTMLElement, keyboard: boolean): void;
}) {
  return (
    <li>
      <button type="button" className="up-row" onClick={e => { onOpen?.(s.id, e.currentTarget, e.detail === 0); hidePanel(e); }} title={`Open ${titleOf(s)}`}>
        <span className="up-who"><Creature {...creatureOf(s)} state={s.state} size={20} /></span>
        <span className="up-text">
          <strong>{titleOf(s)}</strong>
          {files && files.length > 0 && <span className="up-edits">editing {files.join(', ')}</span>}
        </span>
        <span className="up-state">{state} · {ago(s.stateSince, now)}</span>
      </button>
    </li>
  );
}

function HeldFiles({ held }: { held: string[] }) {
  return (
    <details className="up-files">
      <summary>{plural(held.length, 'uncommitted file')}</summary>
      <ul data-testid="update-held">{held.map(f => <li key={f}><code>{f}</code></li>)}</ul>
    </details>
  );
}

/** Shown only while there is something to update: main has work the app lacks, or an update
    runs. It never waits silently: the popover says what holds it and offers the ways on. */
export function UpdateButton({ update, onUpdate, onInstallNow, onCancel, sessions = [], onOpen, now = Date.now() }: {
  update?: AppUpdateState; onUpdate?(): void; onInstallNow?(): void; onCancel?(): void;
  /** The board's sessions, for those working on the app. */
  sessions?: readonly SessionView[];
  /** Opens a session's chat (and travels to its card). */
  onOpen?(id: string, trigger: HTMLElement, keyboard: boolean): void;
  now?: number;
}) {
  if (!update || update.status === 'current' || !onUpdate) return null;
  if (update.status === 'updating' && update.phase !== 'waiting') {
    const installing = update.phase === 'installing';
    const label = installing ? 'Installing…' : 'Building update…';
    const detail = installing ? 'Agent canvas reopens in a moment.' : 'Building the new version while you work. Nothing quits until it is ready.';
    return (
      <button type="button" className="update-app" data-tone="building" data-testid="update-app" disabled
        aria-label={label} title={`${label} ${detail}`}>
        <UpdateMatrix pattern="clock" />
      </button>
    );
  }

  const roots = update.roots ?? [];
  const held = update.status === 'available' ? update.held ?? [] : [];
  const working = appSessions(sessions, roots);
  const edits = attribute(held, working);
  const { title, from } = updateTitle(update.notes);
  const waiting = update.status === 'updating';
  const busy = waiting ? update.busy ?? [] : [];
  const queued = update.queued === true;

  const tone: UpdateTone = waiting ? 'waiting' : queued ? 'queued' : held.length > 0 ? 'held' : update.failed ? 'failed' : 'ready';
  const label = waiting ? `Update ready · ${busy.length === 0 ? 'installing' : `waiting for ${busy.length}`}`
    : queued ? 'Update queued'
    : held.length > 0 ? 'Update on hold'
    : update.failed ? 'Retry update' : 'Update available';
  const detail = waiting ? 'The new version is built. It installs once the busy sessions finish.'
    : queued ? 'The update starts by itself once the sessions working on the app finish.'
    : held.length > 0 ? 'Waiting for work in progress on the app.'
    : update.note ?? (update.failed ? `The last update did not finish (${UPDATE_LOG}).` : null);

  const byTitle = (t: string) => sessions.find(s => titleOf(s) === t) ?? null;
  const start = (e: MouseEvent<HTMLElement>) => { hidePanel(e); onUpdate(); };
  const queue = (e: MouseEvent<HTMLElement>, on: boolean) => { if (on) hidePanel(e); updateApp(on ? 'queue' : 'unqueue').catch(() => {}); };
  const anyway = (e: MouseEvent<HTMLElement>) => { hidePanel(e); updateApp('install-anyway').catch(() => {}); };

  return (
    <>
      <button type="button" className="update-app" data-tone={tone} data-testid="update-app"
        popoverTarget="update-panel" aria-label={label} title={detail ? `${label}. ${detail}` : label}>
        <UpdateMatrix pattern={waiting || queued ? 'clock' : 'download'} />
      </button>
      <aside id="update-panel" popover="auto" className="up-pop" data-testid="update-panel" aria-labelledby="up-title">
        <header className="up-head">
          <h2 id="up-title">{title}</h2>
          {from && <span className="up-from">{from}</span>}
        </header>
        <Changelog notes={update.notes} />

        {waiting && (
          <div className="up-hold" data-testid="update-waiting">
            <p className="up-hold-title"><i aria-hidden="true" />
              {busy.length === 0 ? 'Built. Nothing is busy: Agent canvas quits, installs it and reopens.'
                : `Built. Installs once ${busy.length === 1 ? 'this session finishes' : `these ${busy.length} sessions finish`}`}
            </p>
            {busy.length > 0 && (
              <ul data-testid="update-busy">
                {busy.map((b, i) => {
                  const s = byTitle(b.title);
                  return s ? <SessionRow key={s.id} s={s} state={BUSY_WORDS[b.reason]} now={now} onOpen={onOpen} />
                    : <li key={i} className="up-row is-static"><span className="up-who"><i className="up-dot" /></span>
                      <span className="up-text"><strong>{b.title}</strong></span><span className="up-state">{BUSY_WORDS[b.reason]}</span></li>;
                })}
              </ul>
            )}
          </div>
        )}

        {held.length > 0 && (
          <div className="up-hold" data-testid="update-hold">
            {working.length > 0 ? <>
              <p className="up-hold-title"><i aria-hidden="true" />Waiting for {plural(working.length, 'session')} still working on the app</p>
              <ul data-testid="update-sessions">
                {working.map(s => <SessionRow key={s.id} s={s} files={edits.get(s.id)} state="working" now={now} onOpen={onOpen} />)}
              </ul>
            </> : (
              <p className="up-hold-title is-plain"><i aria-hidden="true" />
                {held.length === 1 ? 'A file the app is built from has' : `${held.length} files the app is built from have`} uncommitted
                changes, and no session is working on them. The update builds once they are committed.
              </p>
            )}
            <HeldFiles held={held} />
          </div>
        )}

        {!waiting && held.length === 0 && (update.note || update.failed) && (
          <p className="up-note" role="status">{update.note ?? `The last update did not finish. See ${UPDATE_LOG}.`}</p>
        )}

        <footer className="update-actions">
          {waiting ? <>
            <button type="button" className="t-btn" data-testid="update-cancel" onClick={e => { hidePanel(e); onCancel?.(); }}>Cancel</button>
            <button type="button" className="t-btn is-primary" data-testid="update-install-now" onClick={e => { hidePanel(e); onInstallNow?.(); }}
              title={busy.length > 0 ? 'Quits now: the busy sessions are interrupted and pick up where they were after the restart' : undefined}>Install now</button>
          </> : queued ? <>
            <span className="up-queued" role="status">Starts by itself once {working.length > 0 ? 'they finish' : 'they are committed'}.</span>
            <button type="button" className="t-btn" data-testid="update-unqueue" onClick={e => queue(e, false)}>Cancel</button>
          </> : held.length > 0 ? <>
            <button type="button" className="t-btn" data-testid="update-anyway" onClick={anyway}
              title={`Builds the ${plural(held.length, 'uncommitted file')} as they are now, then installs once busy sessions finish`}>Install anyway</button>
            <button type="button" className="t-btn is-primary" data-testid="update-queue" onClick={e => queue(e, true)}>
              {working.length > 0 ? 'Update when they finish' : 'Update once committed'}
            </button>
          </> : (
            <button type="button" className="t-btn is-primary" data-testid="update-now" onClick={start}>
              {update.failed ? 'Try again' : 'Update now'}
            </button>
          )}
        </footer>
      </aside>
    </>
  );
}
