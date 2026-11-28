import { useState, useSyncExternalStore } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { ago } from '../ago.ts';
import { attentionOf, doneLabel, isDone, plainText, requestDetail, requestedCommand, requestLabels, titleOf } from '../briefing.ts';
import { interruptionLabel, isInterrupted, limitReady } from '../../../shared/interruption.ts';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';

const narrow = '(max-width: 1239px)';
function subscribeWidth(notify: () => void) {
  const query = window.matchMedia?.(narrow);
  query?.addEventListener('change', notify);
  return () => query?.removeEventListener('change', notify);
}
const pageSizeNow = () => window.matchMedia?.(narrow).matches ? 2 : 3;

/** What the strip says as a whole: 'needs' when anything really needs the owner, else 'look' when
    something was made to look at, 'done' when all it holds is finished work with nothing to check,
    null when it is empty. The heading, the globe and its spark all read this one value
    (shared/attention.ts decides each session). */
export type StripState = 'needs' | 'look' | 'done' | null;
export function stripState(sessions: readonly SessionView[]): StripState {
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

/** The strip's globe: the canvas agent's turning planet (agent/idleGlobe.ts) in the strip's state,
    with an amber spark that blinks only while something really needs the owner (motion.css). */
function Orb({ state }: { state: StripState }) {
  return <i className="orb" aria-hidden="true" data-state={state ?? 'idle'}>
    <i className="orb-planet"><IdleGlobe kind={state ?? 'idle'} /></i>
    {state === 'needs' && <i className="spark" />}
  </i>;
}

/** Blocked requests first, then finished turns that need the owner (a question for them, an
    answer to theirs), then those with something to look at, then finished work with nothing to check. */
const stripRank = (s: SessionView): number => {
  if (!isDone(s)) return 0;
  const a = attentionOf(s);
  return a === 'needs' ? 1 : a === 'look' ? 2 : 3;
};

/** The strip's sessions: those that need the owner (interrupted ones too), requests before
    answered questions before finished work, each the longest waiting first. Independent of
    where the cards sit. */
export function stripOrder(sessions: SessionView[]): SessionView[] {
  return sessions.filter((s) => s.state === 'needs_you')
    .sort((a, b) => stripRank(a) - stripRank(b) || a.stateSince - b.stateSince || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface BriefingProps {
  sessions: SessionView[] | null;
  now: number;
  onSelect(id: string, trigger: HTMLElement, keyboard: boolean): void;
  connected: boolean;
}

export function Briefing({ sessions, now, onSelect, connected }: BriefingProps) {
  // Requests first, then answered questions, then finished work not opened yet; within each the longest waiting first, so
  // a new one joins at the end and the chips already shown stay where they are.
  const waiting = connected ? stripOrder(sessions ?? []) : [];
  // Needs you: blocked, or finished asking or answering the owner; to look at: finished with
  // something made to see; done: finished, nothing to check.
  const needs = waiting.filter((s) => attentionOf(s) === 'needs').length;
  const look = waiting.filter((s) => attentionOf(s) === 'look').length;
  const done = waiting.length - needs - look;
  const state = stripState(waiting);
  const pageSize = useSyncExternalStore(subscribeWidth, pageSizeNow, () => 3);
  const [first, setFirst] = useState(0);
  const last = Math.max(0, Math.ceil(waiting.length / pageSize) - 1);
  const current = Math.min(Math.floor(first / pageSize), last);
  const start = current * pageSize;
  const visible = waiting.slice(start, start + pageSize);
  return (
    <section className="brief" aria-label="Needs you">
      {/* "Needs you" only when something does; else "To look at" in purple when something was made
          to see; finished work alone reads "Done", in its own colour. */}
      {state === 'done'
        ? <h2 className="is-done"><Orb state={state} />Done<span key={`d${done}`} className="brief-done" title={`${done} finished, nothing to check`}>{done}</span></h2>
        : state === 'look'
        ? <h2 className="is-look"><Orb state={state} />To look at<span key={`l${look}`} className="brief-look" title={`${look} with something to look at`}>{look}</span>
          {done > 0 && <span key={`d${done}`} className="brief-done" title={`${done} finished, nothing to check`}>{done} done</span>}</h2>
        : <h2><Orb state={state} />Needs you{needs > 0 && <span key={`b${needs}`} title={`${needs} waiting on you`}>{needs}</span>}
          {look > 0 && <span key={`l${look}`} className="brief-look" title={`${look} with something to look at`}>{look} to look at</span>}
          {done > 0 && <span key={`d${done}`} className="brief-done" title={`${done} finished, nothing to check`}>{done} done</span>}</h2>}
      {visible.length ? <div className="brief-requests">
        {visible.map((s) => {
          const kind = s.need ?? 'reply';
          const label = s.interruption && isInterrupted(s) ? interruptionLabel(s.interruption, now) : isDone(s) ? doneLabel(s) : requestLabels[kind];
          const detail = requestedCommand(s) ?? plainText(requestDetail(s));
          return <button key={s.id} type="button" className={`brief-tag${attentionOf(s) === 'done' ? ' is-done' : attentionOf(s) === 'look' ? ' is-look' : isDone(s) ? ' is-reply' : isInterrupted(s) ? (s.interruption && limitReady(s.interruption, now) ? ' is-ready-continue' : ' is-interrupted') : ''}`} onClick={(e) => onSelect(s.id, e.currentTarget, e.detail === 0)}>
            <span className="brief-icon"><Creature {...creatureOf(s)} label={s.acp?.name} state={isDone(s) ? 'done' : s.state} size={24} /></span>
            <span className="brief-lines"><strong>{titleOf(s)}</strong>
              <span><b>{label}</b>{detail && detail !== label && <span className="brief-detail">{detail}</span>}</span>
            </span>
            <small>{ago(s.stateSince, now)}</small>
          </button>;
        })}
      </div> : <p className="brief-empty">{!connected ? 'Reconnecting…' : !sessions ? 'Connecting to the reader…'
        : sessions.length ? 'No requests waiting' : 'No sessions running'}</p>}
      {last > 0 && <nav className="brief-pages" aria-label="Waiting requests">
        <button aria-label="Previous requests" disabled={current === 0} onClick={() => setFirst(start - pageSize)}>‹</button>
        <span>{start + 1}–{start + visible.length}</span>
        <button aria-label="Next requests" disabled={current === last} onClick={() => setFirst(start + pageSize)}>›</button>
      </nav>}
    </section>
  );
}
