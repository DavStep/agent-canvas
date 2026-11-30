import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import { closeMenu } from '../chat/PanelHeader.tsx';
import { instant } from '../useClosing.ts';
import { BoardGlobe } from './BoardGlobe.tsx';
import './requestGlobes.css';

const labels: Record<AgentRequest['status'], string> = {
  working: 'Working', queued: 'Queued', waiting: 'Needs you', interrupted: 'Interrupted', stopped: 'Stopped', done: 'Done',
};
const live = (task: AgentRequest) => task.status !== 'done' && task.status !== 'stopped';

export function RequestList({ requests, onPick }: { requests: readonly AgentRequest[]; onPick(request: AgentRequest): void }) {
  return <ul className="cs-menu-list" aria-label="Requests">
    {requests.toReversed().map(task => <li key={task.id}>
      <button className="cs-menu-item" type="button" title={task.label} onClick={e => {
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
const SLOT_COUNT = 3;
function fillSlots(slots: (string | null)[], requests: readonly AgentRequest[]) {
  const next = slots.map(id => requests.some(r => r.id === id && r.status !== 'stopped') ? id : null);
  for (const r of requests) {
    const free = next.indexOf(null);
    if (free < 0) break;
    if (live(r) && !next.includes(r.id)) next[free] = r.id;
  }
  return next.every((id, i) => id === slots[i]) ? slots : next;
}

function Moon({ task, slot, active, onPick, onLand }: {
  task: AgentRequest; slot: number; active: boolean; onPick: PickMoon; onLand(): void;
}) {
  const merging = task.status === 'done';
  const land = useEffectEvent(onLand);
  useEffect(() => {
    if (!merging) return;
    if (instant()) { land(); return; }
    // Also releases a slot in a hidden window where animationend may never arrive.
    const timer = window.setTimeout(land, 340);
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
  const [slots, setSlots] = useState<(string | null)[]>(() => Array(SLOT_COUNT).fill(null));
  useLayoutEffect(() => setSlots(old => fillSlots(old, requests)), [requests]);
  const active = requests.filter(live);
  const more = active.filter(r => !slots.includes(r.id)).length;
  return <>
    {slots.map((id, slot) => {
      const task = requests.find(r => r.id === id);
      return task && <Moon key={id} task={task} slot={slot} active={id === activeId} onPick={onPick}
        onLand={() => setSlots(old => fillSlots(old.map(key => key === id ? null : key), requests))} />;
    })}
    {more > 0 && <>
      <button ref={overflow} className="request-more" type="button" popoverTarget="request-overflow" aria-label={more + ' more active requests'}>+{more}</button>
      <div className="cs-menu request-menu" id="request-overflow" popover="auto">
        <p className="cs-menu-label">Active requests</p><RequestList requests={active} onPick={task => { if (overflow.current) onPick(task, overflow.current); }} />
      </div>
    </>}
  </>;
}
