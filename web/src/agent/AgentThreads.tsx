// The canvas agent panel's thread menu (under "New thread ⌄"): every conversation with the agent,
// newest first, the open one marked; a new thread; and, quietly at the foot, what the agent is
// connected to (it used to be a grey line under the title).
import { RequestList } from './RequestGlobes.tsx';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import type { AgentThread } from '../../../shared/types.ts';
import { ago } from '../ago.ts';
import { closeMenu, MetaLine, PlusIcon } from '../chat/PanelHeader.tsx';
import { NEW_THREAD, threadTitle } from './threadTitle.ts';

export function AgentThreads({ threads, requests, onRequest, current, connection, now, onPick, onNew }: {
  onRequest?(task: AgentRequest): void;
  requests?: readonly AgentRequest[];
  threads: readonly AgentThread[];
  /** The thread the panel shows, or null on a new one. */
  current: string | null;
  /** What the agent is connected to ("Claude Code login"). */
  connection: string[];
  now: number;
  onPick(id: string): void;
  onNew?(): void;
}) {
  return (
    <>
      <p className="cs-menu-label">Threads</p>
      <ul className="cs-menu-list" data-testid="agent-threads">
        {current === null && (
          <li><span className="cs-menu-item is-current" aria-current="true"><span className="name">{NEW_THREAD}</span></span></li>
        )}
        {threads.map((t) => (
          <li key={t.id}>
            <button type="button" role="menuitem" className={`cs-menu-item${t.id === current ? ' is-current' : ''}`} aria-current={t.id === current || undefined}
              data-testid="agent-thread" onClick={(e) => { closeMenu(e.currentTarget); if (t.id !== current) onPick(t.id); }}>
              <span className="name">{threadTitle(t.name)}</span>
              <span className="when">{ago(t.lastAt, now)}</span>
            </button>
          </li>
        ))}
        {threads.length === 0 && current !== null && <li className="cs-menu-empty">No other threads yet</li>}
      </ul>
      {onNew && (
        <button type="button" role="menuitem" className="cs-menu-item" onClick={(e) => { closeMenu(e.currentTarget); onNew(); }}>
          <PlusIcon /><span className="name">New thread</span>
        </button>
      )}
      {!!requests?.length && <>
        <p className="cs-menu-label">Recent requests</p><RequestList requests={requests} onPick={task => onRequest ? onRequest(task) : onPick(task.thread)} />
      </>}
      {connection.length > 0 && <p className="cs-menu-foot cs-meta"><MetaLine parts={connection} /></p>}
    </>
  );
}
