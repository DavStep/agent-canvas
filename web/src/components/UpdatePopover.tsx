// The rail's Update button and its popover. Pressing the button opens what the update brings (the
// changelog: main's commits this app lacks, by release), and under it what, if anything, holds the
// update: the sessions still working on the app (its checkout or a worktree), the files they have
// not committed yet, or the busy sessions an update that is built waits for. The actions follow:
// Update now; Update when they finish (queued); Install now and Cancel while it waits.
import { useId, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { inRoots, type AppUpdateState, type UpdateBusy, type UpdateNotes, type UpdateRelease } from '../../../shared/appUpdate.ts';
import { fileEditors } from '../../../shared/updateReview.ts';
import type { RunView } from '../../../shared/runs.ts';
import { ago } from '../ago.ts';
import { titleOf } from '../briefing.ts';
import { runOp, updateApp } from '../bridge.ts';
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

/** The rail control's state, also exposed by its accessible name and tooltip. */
export type UpdateTone = 'ready' | 'held' | 'queued' | 'waiting' | 'failed' | 'building';

/** Sessions working on the app now: working, in its checkout or one of its worktrees. */
export function appSessions(sessions: readonly SessionView[], roots: readonly string[]): SessionView[] {
  if (roots.length === 0) return [];
  return sessions.filter(s => s.state === 'working' && inRoots(s.cwd, roots)).sort((a, b) => a.stateSince - b.stateSince);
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

function SessionRow({ s, state, now, onOpen }: {
  s: SessionView; state: string; now: number; onOpen?(id: string, trigger: HTMLElement, keyboard: boolean): void;
}) {
  return (
    <li>
      <button type="button" className="up-row" onClick={e => { onOpen?.(s.id, e.currentTarget, e.detail === 0); hidePanel(e); }} title={`Open ${titleOf(s)}`}>
        <span className="up-who"><Creature {...creatureOf(s)} state={s.state} size={20} /></span>
        <span className="up-text">
          <strong>{titleOf(s)}</strong>
        </span>
        <span className="up-state">{state} · {ago(s.stateSince, now)}</span>
      </button>
    </li>
  );
}

/** Shown only while there is something to update: main has work the app lacks, or an update
    runs. It never waits silently: the popover says what holds it and offers the ways on. */
export function UpdateButton({ update, onUpdate, onInstallNow, onCancel, sessions = [], runs = [], onOpen, now = Date.now() }: {
  update?: AppUpdateState; onUpdate?(): void; onInstallNow?(): void; onCancel?(): void;
  /** The board's sessions, for those working on the app. */
  sessions?: readonly SessionView[];
  runs?: readonly RunView[];
  /** Opens a session's chat (and travels to its card). */
  onOpen?(id: string, trigger: HTMLElement, keyboard: boolean): void;
  now?: number;
}) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const perform = async (action: () => Promise<unknown> | void) => {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError('');
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { lock.current = false; setPending(false); }
  };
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
  const editors = fileEditors(held, sessions, roots[0] ?? '');
  const needsReview = held.some(file => !editors.has(file));
  const review = runs.find(r => r.updateReview && r.updateReview.installed === update.notes?.installed && r.target.kind === 'new' && r.target.cwd === roots[0]);
  const worker = review?.startedId ? sessions.find(s => s.id === review.startedId) : undefined;
  const reviewState = !review ? null : review.status !== 'started' ? review.reason
    : worker?.stopped || worker?.need === 'interrupted' ? 'Review stopped. Open the chat to decide how to continue.'
    : worker?.state === 'working' ? 'Review worker is working.'
    : worker?.state === 'needs_you' ? 'Review needs your attention.'
    : worker?.state === 'idle' ? 'Review finished. Check the remaining files with the worker.' : 'Review worker started.';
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
    : held.length > 0 ? 'Uncommitted build inputs need review.'
    : queued ? 'Waiting for active work in the checkout to finish.'
    : update.note ?? (update.failed ? `The last update did not finish (${UPDATE_LOG}).` : null);

  const byTitle = (t: string) => sessions.find(s => titleOf(s) === t) ?? null;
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
            <p className="up-hold-title">{plural(held.length, 'uncommitted build input')}</p>
            <ul className="up-inputs" data-testid="update-held">
              {held.map(file => <li key={file}>
                <code>{file}</code>
                {editors.has(file) ? editors.get(file)!.map(s => <button type="button" key={s.id} className="up-editor"
                  onClick={e => { onOpen?.(s.id, e.currentTarget, e.detail === 0); hidePanel(e); }}>Edit reported by {titleOf(s)}</button>)
                  : <span>{review?.updateReview?.files.includes(file) ? 'Included in review' : 'No active editor identified'}</span>}
              </li>)}
            </ul>
            {review ? <div className="up-review" role="status">
              {reviewState}
              {review.node && <button type="button" className="up-editor" onClick={e => {
                onOpen?.(review.node!, e.currentTarget, e.detail === 0); hidePanel(e);
              }}>Open review</button>}
            </div> : needsReview && <p className="up-help">A Strict worker reviews these files and asks for your approval before changing them.</p>}
          </div>
        )}

        {queued && !held.length && working.length > 0 && <div className="up-hold">
          <p className="up-hold-title">Waiting for active app sessions</p>
          <ul>{working.map(s => <SessionRow key={s.id} s={s} state="working" now={now} onOpen={onOpen} />)}</ul>
        </div>}
        {queued && <p className="up-note up-queued">Queued. The updater checks for a clean checkout and for active app sessions to finish.</p>}
        {!waiting && (update.note || update.failed) && <p className="up-note" role="status">{update.note ?? `The last update did not finish. See ${UPDATE_LOG}.`}</p>}
        {update.checkError && <p className="up-note" role="alert">{update.checkError}</p>}
        {error && <p className="up-note" role="alert">{error}</p>}
        <footer className="update-actions">
          {waiting ? <>
            <button type="button" className="t-btn" data-testid="update-cancel" onClick={e => { hidePanel(e); onCancel?.(); }}>Cancel</button>
            <button type="button" className="t-btn is-primary" data-testid="update-install-now" onClick={e => { hidePanel(e); onInstallNow?.(); }}
              title={busy.length > 0 ? 'Quits now: the busy sessions are interrupted and pick up where they were after the restart' : undefined}>Install now</button>
          </> : held.length > 0 || queued || update.checkError ? <>
            {queued && <button type="button" className="t-btn" data-testid="update-unqueue" disabled={pending} onClick={() => void perform(() => updateApp('unqueue'))}>Cancel queue</button>}
            <button type="button" className="t-btn" disabled={pending} onClick={() => void perform(() => updateApp('check'))}>Check again</button>
            {!queued && !update.checkError && <button type="button" className="t-btn" data-testid="update-queue" disabled={pending}
              onClick={() => void perform(() => updateApp('queue'))}>Queue update</button>}
            {needsReview && !review && !update.checkError && <button type="button" className="t-btn is-primary" disabled={pending}
              onClick={() => void perform(() => updateApp('review'))}>Assign review</button>}
            {review?.failure?.canRetry && <button type="button" className="t-btn is-primary" disabled={pending}
              onClick={() => void perform(() => runOp({ type: 'retryRun', id: review.id, attempt: review.failure!.attempt }))}>Retry review</button>}
          </> : (
            <button type="button" className="t-btn is-primary" data-testid="update-now" disabled={pending} onClick={() => void perform(onUpdate)}>
              {update.failed ? 'Try again' : 'Update now'}
            </button>
          )}
        </footer>
      </aside>
    </>
  );
}
