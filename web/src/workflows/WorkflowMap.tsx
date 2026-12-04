import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InfraChipFace } from '../components/InfraChip.tsx';
import type { MatrixState } from '../micro/MatrixGlyph.tsx';
import { plainText } from '../briefing.ts';
import { currentSteps } from './projectOperations.ts';
import { runOp } from '../bridge.ts';
import { PlanStepRow, StepGlyph } from '../plans/PlanChecklist.tsx';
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
        {graph.trunks?.map(trunk => <polyline key={trunk.from} data-kind="handoff" points={trunk.points.map(p => p.x + ',' + p.y).join(' ')} />)}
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
  return [s.retryOf && 'Retry of ' + (map.steps.find(prev => prev.assignmentId === s.retryOf)?.title || 'earlier assignment'), s.handoff && 'Assigned by ' + (s.handoff.from === null ? map.originLabel : name(s.handoff.from)),
    upstream.length && 'After ' + (upstream.length > 1 && s.mode === 'any' ? 'any of ' : '') + upstream.join(' · ')].filter(Boolean).join('. ');
}

function RetryAssignment({ step }: { step: MapStep }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <><button type="button" disabled={busy} onClick={async () => {
    setBusy(true);
    try { await runOp({ type: 'retryRun', id: step.assignmentId ?? step.id, attempt: step.retryAttempt }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }}>Retry assignment</button>{error && <span role="alert">{error}</span>}</>;
}

function Activity({ map }: { map: BoardMap }) {
  const current = currentSteps(map);
  return <div className="wf-activity" aria-label="Current activity">{current.slice(0, 3).map(s => {
    const label = [s.title !== map.title && s.title, plainText(s.activity || (s.detail !== s.state && s.detail) || s.state)].filter(Boolean).join(' · ');
    return <div key={s.id} className="wf-current" title={s.state + ' · ' + label}>
      <StepGlyph status={s.planStatus} /><span><span className="plan-sr">{s.state}. </span>{label}</span>
    </div>;
  })}{current.length > 3 && <small>+{current.length - 3} more active or waiting</small>}</div>;
}

function Details({ map, close, open }: { map: BoardMap; close(): void; open?: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const flows = useWorkflowRuns();
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  return createPortal(<dialog className="wf-map-dialog" ref={dialog} onCancel={close} aria-label={map.title}>
    <header><div><small>{map.kind}</small><h2>{map.title}</h2></div><button onClick={close} aria-label="Close details">×</button></header>
    {map.operation && open && <button type="button" onClick={() => { close(); open(map.operation!.chat); }}>Open request chat</button>}
    {map.task && <p>{map.task}</p>}
    {map.detail && <p>{map.detail}</p>}
    <HatchRule />
    <Activity map={map} />
    <Graph map={map} open={open && (id => { close(); open(id); })} />
    <h3>Step details</h3>
    {map.kind !== 'Workflow' && map.steps.every(s => !s.after.length && !s.external?.length) && <p>No prerequisites recorded.</p>}
    <ol>{map.steps.map(s => {
      const relation = relationship(map, s);
      const flow = flows.find(f => f.id === s.workflowStep?.run);
      const step = flow?.steps.find(step => step.id === s.workflowStep?.step);
      return <li key={s.id}><strong>{s.title}</strong><span>{s.state}</span>
        {s.assignedAt !== undefined && <p>Assigned {new Date(s.assignedAt).toLocaleString()}</p>}
        {relation && <p>{relation}</p>}
        {s.activity && <p>{plainText(s.activity)}</p>}
        {s.detail && s.detail !== s.state && s.detail !== s.activity && <p>{s.detail}</p>}
        {s.retryAttempt !== undefined && <RetryAssignment step={s} />}
        {flow && step && <StepActions run={flow} step={step} stop={false} />}
      </li>;
    })}</ol>
  </dialog>, document.body);
}

export function WorkflowMap({ id }: { id: string }) {
  const data = useWidgetData();
  const map = data?.workflowMaps?.get(id);
  const [details, setDetails] = useState(false);
  const [selected, setSelected] = useState<string>();
  const historyDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = historyDialog.current; if (details && el) { el.showModal(); return () => el.close(); } }, [details]);
  if (!map) return <p className="wk-fallback">This workflow or assignment record is no longer on the board.</p>;
  const history = map.history;
  if (history) {
    const entry = history.find(m => m.id === selected);
    return <section className="wf-map wf-history" data-workflow-map={id} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <button type="button" aria-haspopup="dialog" onClick={() => setDetails(true)}>Operation history <span>{history.length} ↗</span></button>
      {details && createPortal(<dialog className="wf-map-dialog" aria-label="Operation history" ref={historyDialog} onCancel={() => setDetails(false)}>
        <header><h2>Operation history</h2><button aria-label="Close history" onClick={() => setDetails(false)}>×</button></header>
        <ul className="wf-history-list">{history.map(m => <li key={m.id}><button type="button" onClick={() => setSelected(m.id)}>
          <strong>{m.title}</strong><span>{m.steps.length === 1 ? m.steps[0]!.state : m.steps.length + ' tasks'}</span>
        </button></li>)}</ul>
      </dialog>, document.body)}
      {details && entry && <Details map={entry} close={() => setSelected(undefined)} open={data?.openWorkflowChat && (chat => {
        setDetails(false); setSelected(undefined); data.openWorkflowChat?.(chat);
      })} />}
    </section>;
  }
  const foldable = map.kind !== 'Linked plan';
  const compact = foldable && !data?.expandedOperations?.has(id);
  const done = map.done ?? map.steps.filter(s => s.planStatus === 'done' || s.state === 'Skipped').length;
  return <section className="wf-map" data-workflow-map={id} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
    <div className="wf-map-meta"><small>{map.kind}</small><span>{done} / {map.steps.length}</span></div>
    <h3 title={map.task || map.title}>{map.title}</h3>
    <HatchRule />
    <Activity map={map} />
    {!compact && <Graph map={map} open={data?.openWorkflowChat} />}
    <footer>{foldable && <button type="button" aria-expanded={!compact} onClick={() => data?.toggleOperation?.(id)}>{compact ? 'Show tasks' : 'Hide tasks'}</button>}<div className="wf-map-key">
      {!compact && map.steps.some(s => s.after.length) && <span><i aria-hidden="true" />Prerequisite</span>}
      {!compact && map.steps.some(s => s.handoff) && <span><i className="handoff" aria-hidden="true" />Handoff</span>}
    </div>
      <button aria-haspopup="dialog" onClick={() => setDetails(true)}>Details ↗</button></footer>
    {details && <Details map={map} close={() => setDetails(false)} open={data?.openWorkflowChat} />}
  </section>;
}
