import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import type { RunView } from '../../../shared/runs.ts';
import type { SessionView } from '../../../shared/types.ts';
import { needsOwner, plainText, titleOf } from '../briefing.ts';
import { Card, type CardProps } from '../components/Card.tsx';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
import { CardIcon } from '../components/CardIcon.tsx';
import { CanvasLinks } from './CanvasLinks.tsx';
import { cardWaits, isPlanned } from './links.ts';
import type { BoardRun } from './boardGrouping.ts';
import './linkedBoard.css';

function summary(run: BoardRun, byId: ReadonlyMap<string, SessionView>) {
  if (run.board.result) return { tone: 'done', label: 'Completed', detail: plainText(run.board.result.text) || 'Final session finished.' };
  const members = [...run.edges.map(e => byId.get(e.from)), run.node ? byId.get(run.node) : undefined];
  const attention = members.find(s => s && needsOwner(s));
  if (attention) return { tone: 'needs', label: 'Needs you', detail: titleOf(attention) };
  if (run.status === 'blocked') return { tone: 'needs', label: 'Blocked', detail: run.reason };
  if (run.status === 'started') return { tone: 'live', label: 'Final session started', detail: members.at(-1)?.activity || run.reason };
  const ready = run.edges.filter(e => e.state === 'done').length;
  const working = run.edges.filter(e => e.state === 'working').length;
  return { tone: working ? 'live' : 'wait', label: [working && `${working} working`, `${ready} of ${run.edges.length} ready`].filter(Boolean).join(' · '), detail: run.reason };
}

function BoardMark() {
  return <span className="linked-mark" aria-hidden="true">
    <IdleGlobe kind="idle" ring={false} paused />
    <svg className="linked-mark-connections" viewBox="0 0 18 18" focusable="false">
      <path d="m4 9 9-5m-9 5 9 5" fill="none" stroke="currentColor" strokeWidth="1.7"/>
      <g fill="currentColor"><circle cx="4" cy="9" r="2.5"/><circle cx="13" cy="4" r="2.5"/><circle cx="13" cy="14" r="2.5"/></g>
    </svg>
  </span>;
}

export function LinkedBoardCard({ run, byId, open, hit, ref }: {
  run: BoardRun; byId: ReadonlyMap<string, SessionView>; open(): void; hit?: boolean; ref?: Ref<HTMLButtonElement>;
}) {
  const { tone, label, detail } = summary(run, byId);
  return <button type="button" ref={ref} data-linked-run={run.id} data-no-pan=""
    className={`card project-chat-card linked-summary${hit ? ' is-hit' : ''}`} onClick={open}>
    <span className="card-head"><BoardMark/><span><span className="linked-kind">Linked board</span><strong className="title">{run.board.title}</strong></span></span>
    <span className={`linked-status is-${tone}`}><CardIcon name={tone === 'done' ? 'done' : tone === 'needs' ? 'question' : tone === 'live' ? 'tool' : 'clock'}/>{label}</span>
    <span className="project-chat-excerpt" title={detail}>{detail}</span>
    <span className="meta">{run.edges.length + 1} sessions<span className="linked-open">{run.board.result ? 'View result' : 'Open board'} ↗</span></span>
  </button>;
}

type Track = { x: number; y: number; end: number; lane: number; d: string };
export function LinkedBoardView({ run, runs, sessions, project, now, selectedId, onSelect, onBack, onUngroup, onRename }: {
  run: BoardRun; runs?: RunView[]; sessions: SessionView[]; project: string; now: number; selectedId: string | null;
  onSelect: CardProps['onSelect']; onBack(): void; onUngroup(): void; onRename(title: string): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const byId = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);
  const waits = useMemo(() => cardWaits(runs), [runs]);
  const count = run.edges.length;
  // A small fan-in has two rows feeding the middle. A larger one scrolls vertically.
  const tall = count > 8;
  const top = Math.ceil(count / 2);
  const ids = run.edges.map(e => e.from);
  const target = run.node ?? '@destination';
  const membership = JSON.stringify([...ids, target]);
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const graph = host.current!;
    const sources = [...graph.querySelectorAll<HTMLElement>('[data-source]')];
    const gate = graph.querySelector<HTMLElement>('.linked-gate')!;
    const measure = () => {
      const frame = graph.getBoundingClientRect(), dest = gate.getBoundingClientRect();
      const end = dest.left - frame.left, center = dest.top - frame.top + dest.height / 2;
      const pitch = Math.min(11, (dest.height - 16) / Math.max(1, count));
      setTracks(sources.map((el, i) => {
        const box = el.getBoundingClientRect(), upper = i < top;
        const x = (tall ? box.right : box.left + box.width / 2) - frame.left;
        const y = (tall ? box.top + box.height / 2 : upper ? box.bottom : box.top) - frame.top;
        const order = !tall && upper ? top - 1 - i : i;
        const lane = center + (order - (count - 1) / 2) * pitch;
        const radius = Math.min(24, Math.abs(lane - y));
        const d = tall ? `M${x} ${y} C${x + (end-x)*.48} ${y} ${x + (end-x)*.52} ${lane} ${end} ${lane}`
          : `M${x} ${y} V${lane + (upper ? -radius : radius)} Q${x} ${lane} ${x + radius} ${lane} H${end}`;
        return { x, y, end, lane, d };
      }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [graph, gate, ...sources]) observer.observe(el);
    return () => observer.disconnect();
  }, [membership, tall, top, count]);

  function node(id: string, index?: number) {
    const isGate = index === undefined;
    const session = byId.get(id);
    let wait = waits.get(id);
    if (isGate && wait?.kind === 'wait' && wait.runId === run.id && run.status === 'waiting') {
      const ready = run.edges.filter(edge => edge.state === 'done').length;
      wait = { ...wait, reason: run.mode === 'any' ? 'Waiting for any session' : `Waiting · ${ready} of ${count} ready` };
    }
    let style: CSSProperties;
    if (index === undefined) {
      style = tall ? { gridColumn: 3, gridRow: `1 / span ${count}`, minHeight: count * 7 + 20 } : { gridColumn: top + 2, gridRow: 2 };
    } else {
      style = tall ? { gridColumn: 1, gridRow: index + 1 } : { gridColumn: index % top + 1, gridRow: index < top ? 1 : 3 };
    }
    return <div key={id} data-source={isGate ? undefined : id} className={`linked-node${isGate ? ' linked-gate' : ''}`} style={style}
      onPointerEnter={() => setHovered(id)} onPointerLeave={() => setHovered(null)}
      onFocus={() => setFocused(id)} onBlur={() => setFocused(null)}>
      {session ? <Card session={session} selected={selectedId === id} now={now} onSelect={onSelect} wait={wait} dependencyReady={index !== undefined && run.edges[index]?.state === 'done'}/>
        : id !== '@destination' && !isPlanned(id)
          ? <button type="button" className="card linked-absent" data-archived-session={id} onClick={e => onSelect(id, e.currentTarget, e.detail === 0)}>
              <strong>{isGate ? run.board.title : id}</strong><span>Open session history ↗</span></button>
          : <div className="card linked-absent"><strong>{isGate ? run.board.title : id}</strong><p>{isGate && !run.node ? 'Awaiting project orchestrator' : 'Planned session unavailable'}</p></div>}
    </div>;
  }
  const active = hovered ?? focused;
  const status = summary(run, byId);
  return <section className="linked-view" data-no-pan="" aria-label={`Linked board · ${run.board.title}`}
    onKeyDown={e => {
      if (e.key !== 'Escape' || e.defaultPrevented || selectedId || e.target instanceof HTMLInputElement) return;
      e.preventDefault(); e.stopPropagation(); onBack();
    }}>
    <header className="linked-nav">
      <button type="button" ref={back} onClick={onBack}>← {project}</button>
      <button type="button" title="Return the sessions to the project board" onClick={onUngroup}>Ungroup</button>
    </header>
    <div className="linked-scroll"><div className="linked-heading"><BoardMark/><div>
      {name === null ? <button type="button" className="linked-title" title="Rename linked board" onClick={() => setName(run.board.title)}>{run.board.title} <CardIcon name="edit"/></button>
        : <form onSubmit={e => { e.preventDefault(); if (name.trim()) { onRename(name.trim()); setName(null); } }}>
          <input autoFocus aria-label="Board name" maxLength={120} value={name} onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }}/>
          <button disabled={!name.trim()}>Save</button></form>}
      <p>{count + 1} sessions · {status.label}</p></div></div>
      {run.board.result?.text && <p className="linked-result">{plainText(run.board.result.text)}</p>}
      <div ref={host} className={`linked-graph${tall ? ' is-tall' : ''}`} style={{ '--columns': top } as CSSProperties}>
        {ids.map((id, i) => node(id, i))}{node(target)}
        <svg className="linked-tracks" aria-hidden="true">{tracks.map((t, i) => {
          const edge = run.edges[i];
          if (!edge) return null;
          const state = run.board.result && run.mode === 'all' ? 'done' : edge.state;
          return <g key={edge.from} data-state={state} data-trace={active === null ? undefined : active === target || active === edge.from ? 'on' : 'off'}>
            <path className="track-base" d={t.d}/><path className="track-line" d={t.d}/>
            <circle cx={t.x} cy={t.y} r="3.5"/><circle cx={t.end} cy={t.lane} r="3"/>
            <path className="track-arrow" d={`M ${t.end-13} ${t.lane-3} l5 3 -5 3z`}/></g>;
        })}</svg>
        <CanvasLinks insideBoard board={host} scale={() => 1} runs={runs} sessions={sessions}/>
      </div>
    </div>
  </section>;
}
