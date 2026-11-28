import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ActivityEntry, NeedKind, SessionView } from '../../../shared/types.ts';
import { attentionOf, titleOf } from '../briefing.ts';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { cellLevel, LEVELS } from '../agent/idleGlobe.ts';
import type { LogSource } from './logFlight.ts';
import { CardIcon } from './CardIcon.tsx';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

type Tone = 'done' | 'needs' | 'look' | 'interrupted';
export interface LogStatus { tone: Tone; icon: 'done' | 'question' | 'approval' | 'command' | 'alert' | 'look'; label: string }

const BLOCKED: Record<Exclude<NeedKind, 'reply'>, LogStatus> = {
  permission: { tone: 'needs', icon: 'approval', label: 'Approval' },
  question: { tone: 'needs', icon: 'question', label: 'Question' },
  terminal: { tone: 'needs', icon: 'command', label: 'Terminal' },
  interrupted: { tone: 'interrupted', icon: 'alert', label: 'Interrupted' },
};

/** What an entry's pill says. A blocked request keeps its kind. A finished turn is "Done", unless
    it is the session's newest entry and the session, still waiting on that turn, really needs the
    owner by the shared rule (shared/attention.ts): then "Needs you", or "To look at" when it made
    something to see. */
export function logStatus(entry: Pick<ActivityEntry, 'kind'>, session: Parameters<typeof attentionOf>[0] | null | undefined, newest: boolean): LogStatus {
  if (entry.kind !== 'reply') return BLOCKED[entry.kind];
  const attention = newest && session ? attentionOf(session) : null;
  if (attention === 'needs') return { tone: 'needs', icon: 'alert', label: 'Needs you' };
  if (attention === 'look') return { tone: 'look', icon: 'look', label: 'To look at' };
  return { tone: 'done', icon: 'done', label: 'Done' };
}

// Every log planet is the same still. All rows and the travelling portrait share one image.
let planetImage: string | undefined;
function Planet() {
  if (!planetImage) {
    const dots: string[] = [];
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      const { level, size } = cellLevel(x, y, 12, .9);
      if (level) dots.push(`<rect x="${x*2}" y="${y*2}" width="${size*1.7}" height="${size*1.7}" opacity="${level/LEVELS}"/>`);
    }
    planetImage = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#eee">${dots.join('')}</svg>`);
  }
  return <img width="20" height="20" alt="Canvas agent" src={planetImage} />;
}

type LogData = {
  entries: ActivityEntry[];
  sessions?: readonly SessionView[] | null;
  agent?: SessionView | null;
  projectIds?: ReadonlySet<string>;
};
type PickEntry = (id: string, row: HTMLButtonElement, mark: ReactNode, keyboard: boolean) => void;

// Keep a named native button for every entry, so Tab, accessibility navigation and the
// scrollbar cover the whole history. Only the nearby buttons need a portrait and metadata.
const ROW_HEIGHT = 42;
const OVERSCAN = 6;
const VISIBLE_ROWS = 12; // The list is capped at 440 CSS pixels.
const LogRows = memo(function LogRows({ entries, sessions, agent, projectIds, pick }: LogData & { pick: PickEntry }) {
  const [first, setFirst] = useState(0);
  const byId = useMemo(() => new Map((sessions ?? []).map(s => [s.id, s])), [sessions]);
  const today = new Date().toDateString();
  const seen = new Set<string>();
  if (!entries.length) return <p>Completions and review requests will appear here.</p>;
  return <ol onScroll={e => {
    const index = Math.floor(e.currentTarget.scrollTop / ROW_HEIGHT);
    if (Math.abs(first - index) >= OVERSCAN) setFirst(index);
  }}>{entries.map((e, i) => {
    const isAgent = agent?.id === e.sessionId || (!byId.has(e.sessionId) && e.name === 'Canvas agent');
    const session = isAgent ? agent : byId.get(e.sessionId);
    const status = logStatus(e, session, !seen.has(e.sessionId));
    seen.add(e.sessionId);
    const title = titleOf(e);
    const visible = i >= first - 2*OVERSCAN && i < first + VISIBLE_ROWS + 2*OVERSCAN;
    const portrait = () => isAgent ? <Planet /> : session
      ? <Creature {...(projectIds?.has(session.id) ? { provider: 'orchestrator' as const } : creatureOf(session))} state="done" size={20} />
      : <i className="log-dot" />;
    const stamp = visible ? new Date(e.at) : null;
    return <li key={JSON.stringify([e.sessionId, e.kind, e.at])}>
      <button type="button" aria-label={`${status.label}, ${title}${e.folder ? `, ${e.folder}` : ''}`}
        onClick={event => pick(e.sessionId, event.currentTarget, portrait(), event.detail === 0)}>
        <span className="log-who" aria-hidden="true">{visible && portrait()}</span>
        {stamp && <>
          <span className="log-text">
            <strong title={title}>{title}</strong>
            {e.folder && <span className="log-folder">{e.folder}</span>}
          </span>
          <span className="log-meta">
            <span className="log-event" data-tone={status.tone}><CardIcon name={status.icon} />{status.label}</span>
            <time dateTime={stamp.toISOString()} title={stamp.toLocaleString()}>
              {stamp.toDateString() !== today && date.format(stamp) + ' · '}{time.format(stamp)}
            </time>
          </span>
        </>}
      </button>
    </li>;
  })}</ol>;
});

export function ActivityLogMenu({ onOpen, ...data }: LogData & {
  onOpen(id: string, trigger: HTMLElement, keyboard: boolean, source: LogSource): void;
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const onPick = useRef(onOpen);
  onPick.current = onOpen;
  const pick: PickEntry = useCallback((id, row, mark, keyboard) => {
    const log = panel.current, button = trigger.current;
    const icon = row.querySelector<HTMLElement>('.log-who'), list = row.closest('ol');
    if (!log || !button || !icon || !list) return;
    const box = icon.getBoundingClientRect();
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    log.hidePopover();
    onPick.current(id, button, keyboard, { box, mark, icon, restore() {
      if (!log.isConnected) return null;
      log.showPopover();
      if (!row.isConnected) { button.focus({ preventScroll: true }); return null; }
      list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - offset;
      row.focus({ preventScroll: true });
      return icon;
    } });
  }, []);
  return <>
    <button className="canvas-corner-button log-button" ref={trigger} type="button" popoverTarget="activity-log" title="Activity log" aria-label="Log" aria-expanded={open}
      onPointerEnter={() => setMounted(true)} onFocus={() => setMounted(true)}>
      <CardIcon name="history" />
    </button>
    {createPortal(<section className="activity-log" id="activity-log" ref={panel} popover="auto" onBeforeToggle={e => {
      const showing = e.newState === 'open';
      if (showing) { setMounted(true); trigger.current?.setAttribute('data-used', ''); }
      setOpen(showing);
    }} aria-hidden={!open || undefined} aria-labelledby="log-heading">
      <h2 id="log-heading">Activity log</h2>
      {mounted && <LogRows {...data} pick={pick} />}
    </section>, document.body)}
  </>;
}
