import { AGENT_CONNECTIONS, providerOf, type AgentConnection } from '../../../shared/agentConnection.ts';
import type { AgentThread, Snapshot } from '../../../shared/types.ts';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import { closeMenu } from '../chat/PanelHeader.tsx';
import { ProviderDot } from '../creature/Creature.tsx';
import { RequestList } from './RequestGlobes.tsx';

export interface BackendMenu {
  selected?: AgentConnection;
  choices: AgentConnection[];
  chats: NonNullable<Snapshot['globeChats']>;
  pick(c: AgentConnection): void;
  settings(): void;
  history?: AgentThread[];
  archived?: string;
  readHistory(id: string): void;
}

export function BackendPicker({ menu, requests, onRequest }: {
  menu: BackendMenu; requests?: readonly AgentRequest[]; onRequest?(r: AgentRequest): void;
}) {
  return <div className="backend-picker">
    <p className="cs-menu-label">Canvas backend</p>
    {menu.choices.map(c => <button key={c} type="button" role="menuitemradio" aria-checked={c === menu.selected} className="cs-menu-item backend-choice"
      data-provider={providerOf(c)} aria-current={c === menu.selected || undefined}
      onClick={e => { closeMenu(e.currentTarget); menu.pick(c); }}>
      <ProviderDot provider={providerOf(c)} /><span className="name">{AGENT_CONNECTIONS[c]}</span>
      {menu.chats[c]?.state === 'working' && <small>Working</small>}
      {c === menu.selected && <span aria-label="Selected">✓</span>}
    </button>)}
    <button type="button" role="menuitem" className="cs-menu-item" onClick={e => { closeMenu(e.currentTarget); menu.settings(); }}>Manage backends…</button>
    {!!requests?.length && onRequest && <><p className="cs-menu-label">Recent requests</p><RequestList requests={requests} onPick={onRequest} /></>}
    {!!menu.history?.length && <details><summary role="menuitem" className="cs-menu-item">Earlier conversations</summary>
      {menu.history.map(t => <button key={t.id} type="button" role="menuitem" className="cs-menu-item" onClick={e => { closeMenu(e.currentTarget); menu.readHistory(t.id); }}>{t.name || 'Untitled conversation'}</button>)}
    </details>}
  </div>;
}
