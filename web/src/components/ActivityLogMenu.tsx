import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { ActivityEntry, NeedKind, SessionView } from '../../../shared/types.ts';
import { attentionOf, titleOf } from '../briefing.ts';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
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

/** The canvas agent's planet, held still at row size (no ring, no turning). */
function Planet() {
  return <span className="agent-orb is-idle log-planet" style={{ width: 20, height: 20 }} role="img" aria-label="Canvas agent">
    <IdleGlobe kind="idle" paused ring={false} />
  </span>;
}

export function ActivityLogMenu({ entries, sessions, agent, projectIds, onOpen }: {
  entries: ActivityEntry[];
  /** The board's sessions, to show each entry's provider and current state. */
  sessions?: readonly SessionView[] | null;
  /** The canvas agent's session: its entries show the planet. */
  agent?: SessionView | null;
  /** Project orchestrator chats: their entries show the orchestrator. */
  projectIds?: ReadonlySet<string>;
  onOpen(id: string, trigger: HTMLElement, keyboard: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const today = new Date().toDateString();
  const byId = useMemo(() => new Map((sessions ?? []).map(s => [s.id, s])), [sessions]);
  return <>
    <button className="canvas-corner-button log-button" ref={trigger} type="button" popoverTarget="activity-log" title="Activity log" aria-label="Log" aria-expanded={open}>
      <CardIcon name="history" />
    </button>
    {createPortal(<section className="activity-log" id="activity-log" ref={panel} popover="auto" onToggle={e => setOpen(e.newState === 'open')} aria-labelledby="log-heading">
      <h2 id="log-heading">Activity log</h2>
      {open && (entries.length === 0 ? <p>Completions and review requests will appear here.</p> :
        <ol>{entries.map((e, i) => {
          const stamp = new Date(e.at);
          const isAgent = agent?.id === e.sessionId || (!byId.has(e.sessionId) && e.name === 'Canvas agent');
          const session = isAgent ? agent : byId.get(e.sessionId);
          const newest = entries.findIndex(x => x.sessionId === e.sessionId) === i;
          const status = logStatus(e, session, newest);
          const title = titleOf(e);
          return <li key={JSON.stringify([e.sessionId, e.kind, e.at])} style={{ '--i': i } as CSSProperties}>
            <button type="button" aria-label={`${status.label}, ${title}${e.folder ? `, ${e.folder}` : ''}`} onClick={event => {
              panel.current?.hidePopover();
              if (trigger.current) onOpen(e.sessionId, trigger.current, event.detail === 0);
            }}>
              <span className="log-who" aria-hidden="true">
                {isAgent ? <Planet />
                  : session ? <Creature {...(projectIds?.has(session.id) ? { provider: 'orchestrator' as const } : creatureOf(session))} state="done" size={20} />
                  : <i className="log-dot" />}
              </span>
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
            </button>
          </li>;
        })}</ol>)}
    </section>, document.body)}
  </>;
}
