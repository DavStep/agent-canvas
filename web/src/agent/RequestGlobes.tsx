import { MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import { closeMenu } from '../chat/PanelHeader.tsx';
import { instant } from '../useClosing.ts';
import { BoardGlobe } from './BoardGlobe.tsx';
import { mountRequestOrbit, REQUEST_BERTHS, SPIRAL_MS } from './requestOrbit.ts';
import './requestGlobes.css';

const labels: Record<AgentRequest['status'], string> = {
  working: 'Working', queued: 'Queued', waiting: 'Needs you', interrupted: 'Interrupted', stopped: 'Stopped', done: 'Done',
};
const live = (task: AgentRequest) => task.status !== 'done' && task.status !== 'stopped';

export function RequestList({ requests, onPick }: { requests: readonly AgentRequest[]; onPick(request: AgentRequest): void }) {
  return <ul className="cs-menu-list" aria-label="Requests">
    {requests.toReversed().map(task => <li key={task.id}>
      <button role="menuitem" className="cs-menu-item" type="button" title={task.label} onClick={e => {
        closeMenu(e.currentTarget);
        onPick(task);
      }}>
        <span className="name">{task.label}</span><span className="when">{labels[task.status]}</span>
      </button>
    </li>)}
  </ul>;
}

type PickMoon = (request: AgentRequest, trigger: HTMLButtonElement) => void;

const empty: readonly AgentRequest[] = [];
// Each moon keeps its place until its return flight ends. Fill only the vacant slots.
function fillSlots(slots: (string | null)[], requests: readonly AgentRequest[]) {
  const next = slots.map(id => requests.some(r => r.id === id && r.status !== 'stopped') ? id : null);
  for (const r of requests) {
    const free = next.indexOf(null);
    if (free < 0) break;
    if (live(r) && !next.includes(r.id)) next[free] = r.id;
  }
  return next.every((id, i) => id === slots[i]) ? slots : next;
}

function Moon({ task, slot, active, spiralMs, onPick, onLand }: {
  task: AgentRequest; slot: number; active: boolean; spiralMs(): number; onPick: PickMoon; onLand(): void;
}) {
  const merging = task.status === 'done';
  const land = useEffectEvent(onLand);
  const duration = useEffectEvent(spiralMs);
  useEffect(() => {
    if (!merging) return;
    if (instant()) { land(); return; }
    // Release the berth even when the window is hidden and the field has stopped.
    const timer = window.setTimeout(land, duration());
    return () => window.clearTimeout(timer);
  }, [merging]);
  return <button type="button" className="request-moon" data-slot={slot} data-status={task.status}
    inert={merging} aria-expanded={active} aria-label={task.label + ', ' + labels[task.status]} onClick={e => onPick(task, e.currentTarget)}>
    <span className="request-planet"><BoardGlobe fixedDetail /></span>
    {(task.status === 'waiting' || task.status === 'interrupted') && <span className="request-mark" aria-hidden="true">!</span>}
    <span className="request-caption" aria-hidden="true">
      <strong>{task.label}</strong><small>{labels[task.status]}</small>
    </span>
  </button>;
}

export function RequestGlobes({ requests = empty, activeId, onPick }: { requests?: readonly AgentRequest[]; activeId?: string; onPick: PickMoon }) {
  const overflow = useRef<HTMLButtonElement>(null);
  const [slots, setSlots] = useState<(string | null)[]>(() => Array(REQUEST_BERTHS).fill(null));
  useLayoutEffect(() => setSlots(old => fillSlots(old, requests)), [requests]);
  const host = useRef<HTMLDivElement>(null);
  const orbit = useRef<ReturnType<typeof mountRequestOrbit>>(null);
  const occupied = slots.some(Boolean);
  useLayoutEffect(() => {
    if (!host.current) return;
    const field = mountRequestOrbit(host.current);
    orbit.current = field;
    return () => { field.dispose(); orbit.current = null; };
  }, [occupied]);
  useLayoutEffect(() => { orbit.current?.refresh(); }, [slots, requests]);
  const active = requests.filter(live);
  const grouped = active.filter(r => !slots.includes(r.id));
  if (!occupied) return null;
  return <div className="request-orbit" ref={host}>
    {slots.map((id, slot) => {
      const task = requests.find(r => r.id === id);
      return task && <Moon key={id} task={task} slot={slot} active={id === activeId} onPick={onPick}
        spiralMs={() => orbit.current?.spiral ?? SPIRAL_MS}
        onLand={() => setSlots(old => fillSlots(old.map(key => key === id ? null : key), requests))} />;
    })}
    {grouped.length > 0 && <>
      <button ref={overflow} data-slot={REQUEST_BERTHS} className="request-more" type="button" popoverTarget="request-overflow" aria-haspopup="menu" onKeyDown={openMenuOnArrow}
        data-request-open={grouped.some(r => r.id === activeId) || undefined} aria-label={grouped.length + ' more active requests'}>
        <span className="request-planet"><BoardGlobe fixedDetail /></span><span className="request-count">+{grouped.length}</span>
      </button>
      <MenuSurface className="cs-menu request-menu" id="request-overflow" label="Active requests">
        <p className="cs-menu-label">Active requests</p><RequestList requests={active} onPick={task => { if (overflow.current) onPick(task, overflow.current); }} />
      </MenuSurface>
    </>}
  </div>;
}
