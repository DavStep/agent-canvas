import { HatchRule } from '../micro/HatchRule.tsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import type { RunView } from '../../../shared/runs.ts';
import type { SessionView, ZoneLayout } from '../../../shared/types.ts';
import { needsOwner, plainText, titleOf } from '../briefing.ts';
import { Card, type CardProps } from '../components/Card.tsx';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
import { CardIcon } from '../components/CardIcon.tsx';
import { COLUMN_GAP } from '../../../shared/cardSlots.ts';
import { groupLinkedSlots } from '../canvas/linkedSlots.ts';
import { zoneHue } from '../components/ZoneMark.tsx';
import { routeLinks } from './routes.ts';
import { CanvasLinks } from './CanvasLinks.tsx';
import { cardWaits, isPlanned } from './links.ts';
import type { BoardRun } from './boardGrouping.ts';
import './linkedBoard.css';

function summary(run: BoardRun, byId: ReadonlyMap<string, SessionView>) {
  const members = [...run.edges.map(e => byId.get(e.from)), run.node ? byId.get(run.node) : undefined];
  const attention = members.find(s => s && needsOwner(s));
  if (attention) return { tone: 'needs', label: 'Needs you', detail: titleOf(attention) };
  const active = members.filter(s => s?.state === 'working');
  if (run.board.result && active.length) return { tone: 'live', label: `${active.length} working`, detail: titleOf(active[0]!) };
  if (run.board.result) return { tone: 'done', label: 'Completed', detail: plainText(run.board.result.text) || 'Final session finished.' };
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

export function LinkedBoardCard({ run, byId, open, hit, ref, style, onPointerDown }: {
  onPointerDown?: React.PointerEventHandler<HTMLElement>;
  run: BoardRun; byId: ReadonlyMap<string, SessionView>; open(): void; style?: CSSProperties; hit?: boolean; ref?: Ref<HTMLButtonElement>;
}) {
  const { tone, label, detail } = summary(run, byId);
  return <button type="button" ref={ref} style={style} data-linked-run={run.id}
    data-folded-ids={JSON.stringify([...run.edges.map(e => e.from), run.node].filter(Boolean))} onPointerDown={onPointerDown} data-no-pan=""
    className={`card project-chat-card linked-summary${hit ? ' is-hit' : ''}`} onClick={open}>
    <span className="card-head"><BoardMark/><span><span className="linked-kind">Linked board</span><strong className="title">{run.board.title}</strong></span></span>
    <span className={`linked-status is-${tone}`}><CardIcon name={tone === 'done' ? 'done' : tone === 'needs' ? 'question' : tone === 'live' ? 'tool' : 'clock'}/>{label}</span>
    <span className="project-chat-excerpt" title={detail}>{detail}</span>
    <span className="hatch section-rule" aria-hidden="true" />
    <span className="meta">{run.edges.length + 1} sessions<span className="linked-open">{tone === 'done' ? 'View result' : 'Open board'} ↗</span></span>
  </button>;
}

export function LinkedBoardView({ run, runs, sessions, project, returnLabel, zoom, now, selectedId, archivedChats, onArchive, onSelect, onBack, onUngroup, onRename }: {
  run: BoardRun; runs?: RunView[]; sessions: SessionView[]; project: ZoneLayout; returnLabel: string; zoom: number; now: number; selectedId: string | null;
  archivedChats?: Record<string, string>; onArchive(id: string, title: string): void;
  onSelect: CardProps['onSelect']; onBack(): void; onUngroup(): void; onRename(title: string): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const zone = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [tracks, setTracks] = useState<ReturnType<typeof routeLinks>>(() => new Map());
  const byId = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);
  const waits = useMemo(() => cardWaits(runs), [runs]);
  const count = run.edges.length;
  const target = run.node ?? '@destination';
  // Status updates do not change the layout. Rebuild it only when the membership changes.
  const membership = JSON.stringify(run.edges.map(edge => edge.from));
  const { columns, links, numbers } = useMemo(() => {
    const sources: string[] = JSON.parse(membership);
    const visible = (id: string) => !archivedChats || !Object.hasOwn(archivedChats, id);
    const links = visible(target) ? sources.filter(visible).map(from => ({ key: from, from, to: target })) : [];
    const slots = groupLinkedSlots({ columns: [[...sources, target].filter(visible)], earlier: [] }, links);
    return { columns: slots.columns, links, numbers: new Map(slots.columns.flat().map((id, i) => [id, i])) };
  }, [membership, target, archivedChats]);
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  // Background clicks can leave focus on the document. Let editors, popovers and the
  // chat dock handle Escape first, including menus portalled outside the board.
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || selectedId) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable], [role="textbox"], .side-panel')) return;
      if (document.querySelector('dialog[open], [popover]:popover-open, .explorer')) return;
      // Closed MenuSurface popovers retain a role=menu or role=dialog child.
      if ([...document.querySelectorAll('[role="dialog"], [role="menu"]')].some(el => el.checkVisibility({ visibilityProperty: true }))) return;
      e.preventDefault();
      onBack();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [selectedId, onBack]);
  // Match the project canvas transform exactly. The scroll container needs its scaled bounds.
  useLayoutEffect(() => {
    const section = zone.current!;
    const wrapper = space.current!;
    function size() {
      wrapper.style.width = `${section.offsetWidth * zoom}px`;
      wrapper.style.height = `${section.offsetHeight * zoom}px`;
    }
    size();
    const observer = new ResizeObserver(size);
    observer.observe(section);
    return () => observer.disconnect();
  }, [zoom]);
  useLayoutEffect(() => {
    const graph = host.current!;
    const nodes = [...graph.querySelectorAll<HTMLElement>('[data-linked-node]')];
    function measure() {
      const boxes = new Map(nodes.map(el => [el.dataset.linkedNode!, {
        x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight,
      }]));
      setTracks(routeLinks(links, boxes));
    }
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of nodes) observer.observe(el);
    return () => observer.disconnect();
  }, [links]);

  const doneIds = new Set(run.edges.filter(edge => edge.state === 'done').map(edge => edge.from));
  function node(id: string) {
    const isGate = id === target;
    const session = byId.get(id);
    let wait = waits.get(id);
    if (isGate && wait?.kind === 'wait' && wait.runId === run.id && run.status === 'waiting') {
      wait = { ...wait, reason: run.mode === 'any' ? 'Waiting for any session' : `Waiting · ${doneIds.size} of ${count} ready` };
    }
    return <div key={id} data-linked-node={id} className={isGate ? 'linked-gate' : undefined}
      onPointerEnter={() => setHovered(id)} onPointerLeave={() => setHovered(null)}
      onFocus={() => setFocused(id)} onBlur={() => setFocused(null)}>
      {session ? <Card session={session} index={numbers.get(id)} selected={selectedId === id} now={now} onSelect={onSelect} wait={wait} dependencyReady={doneIds.has(id)}/>
        : id !== '@destination' && !isPlanned(id)
          ? <button type="button" className="card linked-absent" data-archived-session={id} onClick={e => onSelect(id, e.currentTarget, e.detail === 0)}>
              <strong>{isGate ? run.board.title : id}</strong><span>Open session history ↗</span></button>
          : <div className="card linked-absent"><strong>{isGate ? run.board.title : id}</strong><p>{isGate && !run.node ? 'Awaiting project orchestrator' : 'Planned session unavailable'}</p></div>}
    </div>;
  }
  const active = hovered ?? focused;
  const status = summary(run, byId);
  return <section className="linked-view" data-no-pan="" aria-label={`Linked board · ${run.board.title}`}>
    <header className="linked-nav">
      <button type="button" className="linked-back" ref={back} onClick={onBack}
        aria-keyshortcuts="Escape" title={`Back to ${returnLabel} (Esc)`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 8H2m5-5L2 8l5 5"/>
        </svg>
        <span>Back to {returnLabel}</span>
      </button>
      <button type="button" title="Return the sessions to the project board" onClick={onUngroup}>Ungroup</button>
    </header>
    <div className="linked-scroll"><div ref={space} className="linked-zone-space">
      <section ref={zone} className="zone linked-zone" aria-label={run.board.title}
      style={{ transform: `scale(${zoom})`, '--zone-hue': zoneHue(project), '--column-gap': `${COLUMN_GAP}px` } as CSSProperties}>
      <header className="zone-label"><BoardMark/>
      {name === null ? <button type="button" className="name linked-title" aria-label={`Rename linked board · ${run.board.title}`} title={run.board.title} onClick={() => setName(run.board.title)}>{run.board.title} <CardIcon name="edit"/></button>
        : <form onSubmit={e => { e.preventDefault(); if (name.trim()) { onRename(name.trim()); setName(null); } }}>
          <input className="zone-rename" autoFocus aria-label="Board name" maxLength={120} value={name} onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }}/>
          <button disabled={!name.trim()}>Save</button></form>}
      <span className="n">{count + 1} sessions · {status.label}</span><HatchRule className="zone-rule" /></header>
      {run.board.result?.text && <p className="linked-result">{plainText(run.board.result.text)}</p>}
      <div ref={host} className="cards linked-graph">
        {columns.map((column, i) => <div key={i} className="col">{column.map(node)}</div>)}
        <svg className="linked-tracks" aria-hidden="true">{run.edges.map(edge => {
          const t = tracks.get(edge.from);
          if (!t) return null;
          const state = run.board.result && run.mode === 'all' ? 'done' : edge.state;
          return <g key={edge.from} data-state={state} data-trace={active === null ? undefined : active === target || active === edge.from ? 'on' : 'off'}>
            <path className="track-base" d={t.d}/><path className="track-line" d={t.d}/>
            <circle cx={t.start.x} cy={t.start.y} r="2.5"/>
            <path className="track-arrow" d={t.arrow}/></g>;
        })}</svg>
        <CanvasLinks onArchive={onArchive} insideBoard board={host} scale={() => zoom} runs={runs} sessions={sessions}/>
      </div>
    </section></div></div>
  </section>;
}
