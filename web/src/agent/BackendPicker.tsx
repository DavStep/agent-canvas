import { useRef } from 'react';
import type { AccountsView } from '../../../shared/account.ts';
import type { BackendChoice, BackendKey } from '../../../shared/agentConnection.ts';
import type { AgentThread, Snapshot } from '../../../shared/types.ts';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import { closeMenu } from '../chat/PanelHeader.tsx';
import { RequestList } from './RequestGlobes.tsx';
import { BackendRows, useBackendChoices } from './SwitchBackends.tsx';

export interface BackendMenu {
  /** The backend the canvas agent is on (agentConnection.ts BackendKey), and what the owner calls it. */
  selected?: BackendKey;
  selectedName?: string;
  /** What the owner calls any backend ("Codex subscription", "Claude · Work"). */
  label(key: BackendKey): string;
  /** The conversation the agent is on now (it moves with a switch), if it has one. */
  conversation?: string;
  /** The canvas agent's conversation per backend. */
  chats: NonNullable<Snapshot['globeChats']>;
  /** Moves the conversation to that login, or (with none yet) starts there. `resume`: its last turn
      was cut off by a usage limit, and the other login goes on with it. */
  pick(c: BackendChoice, resume?: boolean): void;
  settings(): void;
  history?: AgentThread[];
  archived?: string;
  readHistory(id: string): void;
  accounts?: AccountsView | null;
  now?: number;
}

export function BackendPicker({ menu, requests, onRequest }: {
  menu: BackendMenu; requests?: readonly AgentRequest[]; onRequest?(r: AgentRequest): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { rows, error } = useBackendChoices(root);
  const moving = !!menu.conversation && !menu.archived;
  return <div className="backend-picker" ref={root}>
    <p className="cs-menu-label">{moving ? 'Continue on' : 'Canvas backend'}</p>
    <BackendRows rows={rows} current={menu.selected} accounts={menu.accounts} now={menu.now ?? Date.now()} error={error}
      onPick={c => menu.pick(c)} />
    {moving && <p className="cs-menu-empty">This conversation moves with the agent.</p>}
    <button type="button" role="menuitem" className="cs-menu-item" onClick={e => { closeMenu(e.currentTarget); menu.settings(); }}>Manage backends…</button>
    {!!requests?.length && onRequest && <><p className="cs-menu-label">Recent requests</p><RequestList requests={requests} onPick={onRequest} /></>}
    {!!menu.history?.length && <details><summary role="menuitem" className="cs-menu-item">Earlier conversations</summary>
      {menu.history.map(t => <button key={t.id} type="button" role="menuitem" className="cs-menu-item" onClick={e => { closeMenu(e.currentTarget); menu.readHistory(t.id); }}>{t.name || 'Untitled conversation'}</button>)}
    </details>}
  </div>;
}
