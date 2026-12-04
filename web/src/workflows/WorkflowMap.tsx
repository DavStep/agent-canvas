import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HatchRule } from '../micro/HatchRule.tsx';
import { useWidgetData } from '../widgets/data.tsx';
import { StepActions } from './StepRow.tsx';
import { useWorkflowRuns } from './store.ts';
import type { BoardMap, MapStep } from './boardMaps.ts';
import './workflowMap.css';

const LIMIT = 4;
const ROW = 32;
function tone({ state, planStatus }: MapStep) {
  if (planStatus) {
    switch (planStatus) {
      case 'active': return 'live';
      case 'needs_you': return 'needs';
      case 'failed': case 'blocked': return 'bad';
      case 'done': return 'done';
      default: return 'quiet';
    }
  }
  if (['Review needed', 'Needs you', 'Needs approval', 'Has a question'].includes(state)) return 'needs';
  if (['Failed', 'Interrupted', 'Blocked'].includes(state)) return 'bad';
  if (['Working', 'Starting', 'In progress'].includes(state)) return 'live';
  if (state === 'Done') return 'done';
  return 'quiet';
}

function Graph({ steps, open }: { steps: MapStep[]; open?: (id: string) => void }) {
  const edges = steps.flatMap((step, to) => step.after.flatMap(from => {
    const at = steps.findIndex(s => s.id === from);
    return at < 0 ? [] : [{ from: at, to }];
  }));
  // Carry an edge in its own lane across intervening rows. The first child continues
  // its parent's lane; another child forks beside it and a join reunites the lanes.
  const lanes = new Map<number, number>();
  const routes: { from: number; to: number; lane: number }[] = [];
  for (let i = 0; i < steps.length; i++) {
    const incoming = routes.filter(e => e.to === i);
    const occupied = new Set(routes.filter(e => e.from < i && e.to > i).map(e => e.lane));
    const free = () => { let n = 0; while (occupied.has(n)) n++; return n; };
    const lane = incoming.length ? Math.min(...incoming.map(e => e.lane)) : free();
    lanes.set(i, lane);
    edges.filter(e => e.from === i && e.to > i).forEach((e, k) => {
      const next = k === 0 && !occupied.has(lane) ? lane : free();
      routes.push({ ...e, lane: next });
      occupied.add(next);
    });
  }
  const back = edges.filter(e => e.from > e.to);
  const rightmost = Math.max(0, ...lanes.values(), ...routes.map(e => e.lane));
  const pitch = Math.min(16, 70 / Math.max(1, rightmost + (back.length ? 1 : 0)));
  const x = (lane: number) => 6 + pitch * lane;
  const width = x(rightmost + (back.length ? 1 : 0)) + 9;
  const y = (i: number) => (i + .5) * ROW;
  return <div className="wf-map-graph" style={{ gridTemplateColumns: width + 'px minmax(0, 1fr)' }}>
    <svg width={width} height={steps.length * ROW} aria-hidden="true">
      {routes.map(({ from, to, lane }) => {
        const start = x(lanes.get(from)!), end = x(lanes.get(to)!), track = x(lane);
        return <path key={from + '-' + to} d={`M${start} ${y(from)} C${start} ${y(from)+10} ${track} ${y(from)+5} ${track} ${y(from)+14} V${y(to)-14} C${track} ${y(to)-5} ${end} ${y(to)-10} ${end} ${y(to)}`} />;
      })}
      {back.map(({ from, to }) => <path key={from + '-' + to}
        d={`M${x(lanes.get(from)!)} ${y(from)} H${x(rightmost + 1)} V${y(to)} H${x(lanes.get(to)!)+4} l3 -3 m-3 3 3 3`} />)}
      {steps.map((s, i) => <circle key={s.id} className={'map-' + tone(s)} cx={x(lanes.get(i)!)} cy={y(i)} r="3.5" />)}
    </svg>
    <div>{steps.map(s => {
      const content = <><span>{s.title}</span><small className={'map-' + tone(s)}>{s.state}</small></>;
      return s.chat && open ? <button key={s.id} className="wf-map-row" title={'Open ' + s.title} onClick={() => open(s.chat!)}>{content}</button>
        : <div key={s.id} className="wf-map-row">{content}</div>;
    })}</div>
  </div>;
}

function Details({ map, close, open }: { map: BoardMap; close(): void; open?: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const flows = useWorkflowRuns();
  const flow = flows.find(f => 'workflow:' + f.id === map.id);
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  return createPortal(<dialog className="wf-map-dialog" ref={dialog} onCancel={close} aria-label={map.title}>
    <header><div><small>{map.kind}</small><h2>{map.title}</h2></div><button onClick={close} aria-label="Close details">×</button></header>
    {map.task && <p>{map.task}</p>}
    {map.detail && <p>{map.detail}</p>}
    <HatchRule />
    <Graph steps={map.steps} open={open && (id => { close(); open(id); })} />
    <h3>Step details</h3>
    {map.kind !== 'Workflow' && map.steps.every(s => !s.after.length && !s.external?.length) && <p>No dependencies recorded.</p>}
    <ol>{map.steps.map(s => {
      const after = [...s.after.map(id => map.steps.find(p => p.id === id)?.title ?? id), ...s.external ?? []];
      const step = flow?.steps.find(step => step.id === s.id);
      return <li key={s.id}><strong>{s.title}</strong><span>{s.state}</span>
        {s.assignedAt !== undefined && <p>Assigned {new Date(s.assignedAt).toLocaleString()}</p>}
        {after.length > 0 && <p>After {after.length > 1 && s.mode === 'any' ? 'any of ' : ''}{after.join(' · ')}</p>}
        {s.detail && s.detail !== s.state && <p>{s.detail}</p>}
        {flow && step && <StepActions run={flow} step={step} stop={false} />}
      </li>;
    })}</ol>
  </dialog>, document.body);
}

export function WorkflowMap({ id }: { id: string }) {
  const data = useWidgetData();
  const map = data?.workflowMaps?.get(id);
  const [details, setDetails] = useState(false);
  if (!map) return <p className="wk-fallback">This workflow or assignment record is no longer on the board.</p>;
  const focus = map.steps.find(s => tone(s) === 'needs') ?? map.steps.find(s => tone(s) === 'bad') ?? map.steps.find(s => tone(s) === 'live');
  const done = map.done ?? map.steps.filter(s => s.state === 'Done' || s.state === 'Skipped').length;
  return <section className="wf-map" data-workflow-map={id} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
    <div className="wf-map-meta"><small>{map.kind}</small><span>{done} / {map.steps.length}</span></div>
    <h3 title={map.task || map.title}>{map.title}</h3>
    <HatchRule />
    <Graph steps={map.steps.slice(0, LIMIT)} open={data?.openWorkflowChat} />
    <footer><span title={map.detail}>{focus ? focus.state + ' · ' + focus.title : map.detail || ''}</span>
      <button onClick={() => setDetails(true)}>{map.steps.length > LIMIT ? 'All ' + map.steps.length + ' steps' : 'Details'} ↗</button></footer>
    {details && <Details map={map} close={() => setDetails(false)} open={data?.openWorkflowChat} />}
  </section>;
}

export const mapTileHeight = (count: number) => 112 + Math.min(count, LIMIT) * ROW;
