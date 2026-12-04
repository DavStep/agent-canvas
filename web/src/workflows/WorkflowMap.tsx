import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InfraChipFace } from '../components/InfraChip.tsx';
import type { MatrixState } from '../micro/MatrixGlyph.tsx';
import { PlanStepRow } from '../plans/PlanChecklist.tsx';
import { mapLayout, MAX_GRAPH_HEIGHT, origin, taskKey } from './mapLayout.ts';
import { HatchRule } from '../micro/HatchRule.tsx';
import { useWidgetData } from '../widgets/data.tsx';
import { StepActions } from './StepRow.tsx';
import { useWorkflowRuns } from './store.ts';
import type { BoardMap, MapStep } from './boardMaps.ts';
import './workflowMap.css';

const operationPlate = {
  pending: 'idle', active: 'working', done: 'done', needs_you: 'needs', failed: 'interrupted', blocked: 'interrupted', skipped: 'idle',
} satisfies Record<MapStep['planStatus'], MatrixState>;

function Graph({ map, open }: { map: BoardMap; open?: (id: string) => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const el = viewport.current!;
    const size = () => setWidth(el.clientWidth || undefined);
    size();
    const observer = new ResizeObserver(size);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const arrow = useId().replaceAll(':', '');
  const graph = mapLayout(map.steps, width);
  const css = (id: string) => {
    const box = graph.boxes.get(id)!;
    return { left: box.x, top: box.y, width: box.width, height: box.height };
  };
  return <div className="wf-graph-scroll" ref={viewport} tabIndex={graph.height > MAX_GRAPH_HEIGHT ? 0 : undefined}
    aria-label={map.title + ' task diagram'} role="region">
    <div className="wf-task-graph" style={{ width: graph.width, height: graph.height }}>
      <svg className="wf-routes" width={graph.width} height={graph.height} aria-hidden="true">
        <defs><marker id={arrow} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0 0 L8 4 L0 8 L2 4 Z" /></marker></defs>
        {graph.edges.map(edge => <polyline key={JSON.stringify([edge.from, edge.to, edge.kind])} data-from={edge.from} data-to={edge.to}
          data-kind={edge.kind} points={edge.points.map(p => p.x + ',' + p.y).join(' ')} markerEnd={`url(#${arrow})`} />)}
      </svg>
      {graph.boxes.has(origin) && <div className="wf-map-origin" style={css(origin)} title={map.originLabel}>{map.originLabel}</div>}
      <ol aria-label={map.title + ' tasks'}>{map.steps.map(s => <PlanStepRow key={s.id} step={{ ...s, status: s.planStatus, word: s.state }}
        compact={false} style={css(taskKey(s.id))} onOpen={open} relationship={relationship(map, s)}>
        {s.chatKind === 'infra' ? <InfraChipFace title={s.title} label={s.state} plate={operationPlate[s.planStatus]} /> : undefined}
      </PlanStepRow>)}</ol>
    </div>
  </div>;
}

function relationship(map: BoardMap, s: MapStep) {
  const name = (id: string) => map.steps.find(step => step.id === id)?.title ?? id;
  const upstream = [...s.after.map(name), ...s.external ?? []];
  return [s.handoff && 'Assigned by ' + (s.handoff.from === null ? map.originLabel : name(s.handoff.from)),
    upstream.length && 'After ' + (upstream.length > 1 && s.mode === 'any' ? 'any of ' : '') + upstream.join(' · ')].filter(Boolean).join('. ');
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
    <Graph map={map} open={open && (id => { close(); open(id); })} />
    <h3>Step details</h3>
    {map.kind !== 'Workflow' && map.steps.every(s => !s.after.length && !s.external?.length) && <p>No dependencies recorded.</p>}
    <ol>{map.steps.map(s => {
      const relation = relationship(map, s);
      const step = flow?.steps.find(step => step.id === s.id);
      return <li key={s.id}><strong>{s.title}</strong><span>{s.state}</span>
        {s.assignedAt !== undefined && <p>Assigned {new Date(s.assignedAt).toLocaleString()}</p>}
        {relation && <p>{relation}</p>}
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
  const done = map.done ?? map.steps.filter(s => s.planStatus === 'done' || s.state === 'Skipped').length;
  return <section className="wf-map" data-workflow-map={id} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
    <div className="wf-map-meta"><small>{map.kind}</small><span>{done} / {map.steps.length}</span></div>
    <h3 title={map.task || map.title}>{map.title}</h3>
    <HatchRule />
    <Graph map={map} open={data?.openWorkflowChat} />
    <footer><div className="wf-map-key">
      {map.steps.some(s => s.after.length) && <span><i aria-hidden="true" />Prerequisite</span>}
      {map.steps.some(s => s.handoff) && <span><i className="handoff" aria-hidden="true" />Handoff</span>}
    </div>
      <button onClick={() => setDetails(true)}>Details ↗</button></footer>
    {details && <Details map={map} close={() => setDetails(false)} open={data?.openWorkflowChat} />}
  </section>;
}
