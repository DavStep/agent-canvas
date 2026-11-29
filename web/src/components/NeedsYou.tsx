// The top bar's "need you" chip and what it opens: every session waiting on the owner, why, and how
// long, the requests first, then what a turn made to look at (purple); finished work with nothing
// to check folds into a "✓ N done" line at the bottom. One rule decides which is which everywhere
// (shared/attention.ts, via briefing.ts).
import { useRef, useState, type KeyboardEvent } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { ago } from '../ago.ts';
import { attentionOf, doneLabel, isDone, plainText, requestDetail, requestedCommand, requestLabels, titleOf } from '../briefing.ts';
import { interruptionLabel, isInterrupted, limitReady } from '../../../shared/interruption.ts';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';

/** What the waiting sessions say as a whole: 'needs' when anything really needs the owner, else
    'look' when a turn made something to look at, 'done' when all of it is finished work with
    nothing to check, null when nothing waits. The chip, its popover's heading and the planet's tint
    all read this one value. */
export type WaitingState = 'needs' | 'look' | 'done' | null;
export function waitingState(sessions: readonly SessionView[]): WaitingState {
  let look = false;
  let done = false;
  for (const s of sessions) {
    const a = attentionOf(s);
    if (a === 'needs') return 'needs';
    if (a === 'look') look = true;
    if (a === 'done') done = true;
  }
  return look ? 'look' : done ? 'done' : null;
}

/** Blocked requests first, then finished turns that need the owner (a question for them, an
    answer to theirs), then those that made something to look at, then finished work with nothing
    to check. */
const rank = (s: SessionView): number => {
  if (!isDone(s)) return 0;
  const a = attentionOf(s);
  return a === 'needs' ? 1 : a === 'look' ? 2 : 3;
};

/** The sessions waiting on the owner (interrupted ones too), requests before answered questions
    before finished work, each the longest waiting first, so a new one joins at the end of its
    kind. Independent of where the cards sit. */
export function waitingOrder(sessions: readonly SessionView[]): SessionView[] {
  return sessions.filter((s) => s.state === 'needs_you')
    .sort((a, b) => rank(a) - rank(b) || a.stateSince - b.stateSince || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const MENU_ID = 'needs-menu';
const hide = () => document.getElementById(MENU_ID)?.hidePopover?.();

function Row({ s, now, onOpen }: { s: SessionView; now: number; onOpen(id: string, keyboard: boolean): void }) {
  const kind = s.need ?? 'reply';
  const label = s.interruption && isInterrupted(s) ? interruptionLabel(s.interruption, now) : isDone(s) ? doneLabel(s) : requestLabels[kind];
  const detail = requestedCommand(s) ?? plainText(requestDetail(s));
  const tone = label === 'Answered' ? ' is-answered' : attentionOf(s) === 'done' ? ' is-done' : attentionOf(s) === 'look' ? ' is-look' : isDone(s) ? ' is-reply'
    : isInterrupted(s) ? (s.interruption && limitReady(s.interruption, now) ? ' is-ready-continue' : ' is-interrupted') : '';
  return (
    <li>
      <button type="button" className={`needs-row${tone}`} onClick={(e) => onOpen(s.id, e.detail === 0)}>
        <span className="needs-icon"><Creature {...creatureOf(s)} label={s.acp?.name} state={isDone(s) ? 'done' : s.state} size={24} /></span>
        <span className="needs-lines"><strong>{titleOf(s)}</strong>
          <span><b>{label}</b>{detail && detail !== label && <span className="needs-detail">{detail}</span>}</span>
        </span>
        <small>{ago(s.stateSince, now)}</small>
      </button>
    </li>
  );
}

export interface NeedsChipProps {
  sessions: readonly SessionView[];
  now: number;
  /** Opens that session's chat; `trigger` is where focus returns when it closes (the chip). */
  onOpen(id: string, trigger: HTMLElement, keyboard: boolean): void;
}

/** The sidebar row shows the highest-priority waiting state and its count. */
export function NeedsChip({ sessions, now, onOpen }: NeedsChipProps) {
  const chip = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const [showDone, setShowDone] = useState(false);
  const waiting = waitingOrder(sessions);
  const needs = waiting.filter((s) => attentionOf(s) === 'needs');
  const look = waiting.filter((s) => attentionOf(s) === 'look');
  const done = waiting.filter((s) => { const a = attentionOf(s); return a !== 'needs' && a !== 'look'; });
  // Above the "✓ N done" line: what needs the owner, then what there is to look at.
  const shown = [...needs, ...look];
  const state = waitingState(waiting);

  if (state === null) {
    return <span className="needs-chip is-clear" data-testid="needs-chip" role="status"><Tick />all clear</span>;
  }
  // Finished work alone is listed outright; next to anything else it folds behind its line.
  const doneOpen = shown.length === 0 || showDone;
  const open = (id: string, keyboard: boolean) => {
    hide();
    onOpen(id, chip.current!, keyboard);
  };
  const rows = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    const list = rows();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : null;
    if (to === null || list.length === 0) return;
    e.preventDefault();
    list[(to + list.length) % list.length]!.focus();
  };
  const count = state === 'needs' ? needs.length : state === 'look' ? look.length : done.length;
  const action = state === 'needs' ? 'Review requests' : state === 'look' ? 'Review results' : 'Finished sessions';
  const summary = state === 'needs' ? `${needs.length} ${needs.length === 1 ? 'needs' : 'need'} you`
    : state === 'look' ? `${look.length} to look at` : `${done.length} done`;
  const also = [state === 'needs' && look.length ? `${look.length} to look at` : '', state !== 'done' && done.length ? `${done.length} done` : ''].filter(Boolean);
  return (
    <>
      <button ref={chip} type="button" className={`needs-chip is-${state}`} data-testid="needs-chip" popoverTarget={MENU_ID}
        aria-haspopup="true" aria-label={[action, summary, ...also].join(', ')}>
        {state === 'needs' ? <i className="needs-dot" aria-hidden="true" /> : state === 'look' ? <Eye /> : <Tick />}
        <span>{action}</span>
        <span className="needs-count">{count}</span>
        <svg className="needs-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="m3.5 2 3 3-3 3" /></svg>
      </button>
      {/* No dialog role: a closed one would read as an open overlay to the preview (PreviewPane's
          OVERLAY), hiding its live page. The popover itself says when it is open. */}
      <aside ref={menu} id={MENU_ID} popover="auto" className="needs-menu" data-testid="needs-menu"
        aria-label={HEADING[state]} onKeyDown={onKeyDown}
        onToggle={(e) => { if (e.newState === 'open') rows()[0]?.focus(); else setShowDone(false); }}
        // Tabbing out closes it, as a press outside does (the chip toggles it itself).
        onBlur={(e) => { const to = e.relatedTarget as Node | null; if (to && to !== chip.current && !menu.current?.contains(to)) hide(); }}>
        <h2>{HEADING[state]}</h2>
        {shown.length > 0 && <ul>{shown.map((s) => <Row key={s.id} s={s} now={now} onOpen={open} />)}</ul>}
        {done.length > 0 && shown.length > 0 && (
          <button type="button" className="needs-done-line" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}
            title="Finished, nothing to check">
            <Tick />{done.length} done
            <svg className="needs-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" /></svg>
          </button>
        )}
        {done.length > 0 && doneOpen && <ul className="is-done">{done.map((s) => <Row key={s.id} s={s} now={now} onOpen={open} />)}</ul>}
      </aside>
    </>
  );
}

const HEADING: Record<'needs' | 'look' | 'done', string> = { needs: 'Needs you', look: 'To look at', done: 'Done' };

/** Something made to see: a small eye, in the chip's purple. */
function Eye() {
  return <svg className="needs-tick needs-eye" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 6S3.4 2.8 6 2.8 10.5 6 10.5 6 8.6 9.2 6 9.2 1.5 6 1.5 6Z" /><circle cx="6" cy="6" r="1.4" /></svg>;
}

function Tick() {
  return <svg className="needs-tick" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>;
}
