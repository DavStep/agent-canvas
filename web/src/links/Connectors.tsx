// The lines between linked cards ("B runs after A"), drawn on the board so they pan and zoom with
// it, and the port a link is dragged from. Card places are read from the page (each card's box on
// the board, transforms included), so a line follows a card that is dragged, glides to a new slot
// or rides a moving zone: it is drawn again after every render and on every frame while anything
// on the board moves (kick). See docs/links.md.
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref, type RefObject } from 'react';
import { routeLinks } from './routes.ts';
import { curve, type Box, type Line } from './links.ts';

/** How long lines are redrawn every frame after something may have started moving. */
const FOLLOW_MS = 480;

export interface ConnectorsHandle {
  /** Something on the board may move for a while (a card glide): follow it. */
  kick(ms?: number): void;
}

export interface ConnectorsProps {
  outside?: ReadonlyMap<string, string>;
  board: RefObject<HTMLDivElement | null>;
  /** The view's zoom now. */
  scale(): number;
  lines: Line[];
  /** A card's name for labels ("Fix login"). */
  nameOf(id: string): string;
  /** A link dragged from one card onto another: `to` runs after `from`. */
  onLink(from: string, to: string): void;
  onNewSession?(from: string, zoneId?: string): void;
  /** The line's ×. */
  onUnlink(from: string, to: string): void;
  /** Whether a card may start a link (not a planned card, not one being dragged). */
  canLink?(id: string): boolean;
  ref?: Ref<ConnectorsHandle>;
}

const cardEl = (board: HTMLElement, id: string): HTMLElement | null =>
  board.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`);

/** A card's box in board coordinates. */
function boxOf(b: DOMRect, el: HTMLElement, k: number): Box {
  const r = el.getBoundingClientRect();
  return { x: (r.left - b.left) / k, y: (r.top - b.top) / k, width: r.width / k, height: r.height / k };
}

type Drag = { from: string; at: { x: number; y: number }; over: string | null };

export function Connectors({ board, scale, lines: allLines, outside, nameOf, onLink, onNewSession, onUnlink, canLink = () => true, ref }: ConnectorsProps) {
  const { lines, markers } = useMemo(() => {
    if (!outside) return { lines: allLines, markers: [] };
    const lines: Line[] = [];
    const labels = new Map<string, string[]>();
    for (const line of allLines) {
      const from = outside.get(line.from), to = outside.get(line.to);
      if (from === undefined && to === undefined) { lines.push(line); continue; }
      if (from !== undefined && to !== undefined) continue;
      const id = from !== undefined ? line.to : line.from;
      const detail = from !== undefined ? `Runs after ${nameOf(line.from)} in ${from}` : `Followed by ${nameOf(line.to)} in ${to}`;
      const list = labels.get(id) ?? [];
      list.push(detail);
      labels.set(id, list);
    }
    return { lines, markers: [...labels].map(([id, details]) => ({ id, details })) };
  }, [allLines, outside, nameOf]);
  const svg = useRef<SVGSVGElement>(null);
  const port = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  /** The card under the pointer, any card: its lines show their ×. */
  const [focused, setFocused] = useState<string | null>(null);
  const [near, setNear] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const until = useRef(0);
  const frame = useRef(0);
  const previous = useRef<{ geometry: string; paths: ReturnType<typeof routeLinks> } | null>(null);

  /** Puts every line, the port and the line in the hand where the cards are now. */
  const paint = useCallback(() => {
    const host = board.current;
    const layer = svg.current;
    if (!host || !layer) return;
    const p = port.current;
    const d = dragRef.current;
    const id = d?.from ?? hovered;
    if (!lines.length && !markers.length && !id && !d) {
      if (p && !p.hidden) p.hidden = true;
      return;
    }
    const k = scale() || 1;
    const origin = host.getBoundingClientRect();
    const boxes = new Map<string, Box>();
    const obstacles: Box[] = [];
    const sectionCards = new Set<string>();
    let paths = previous.current?.paths;
    if (lines.length || markers.length) {
      const foldedInto = new Map<string, string>();
      for (const el of host.querySelectorAll<HTMLElement>('.card[data-card-id], .linked-summary, .board-item-tile, .board-item-free, .board-tile, .zone-label, .zone-band-title, .zone-earlier-toggle')) {
        if (el.closest('[inert]')) continue;
        const r = boxOf(origin, el, k);
        if (!r.width || !r.height) continue;
        // Panning can introduce subpixel noise in otherwise identical board coordinates.
        const snap = (value: number) => Math.round(value * 16) / 16;
        const box = { x: snap(r.x), y: snap(r.y), width: snap(r.width), height: snap(r.height) };
        if (el.dataset.cardId) {
          boxes.set(el.dataset.cardId, box);
          // Opening the older group also reveals its dependencies, even across bands.
          if (el.hasAttribute('data-conversation') && !el.closest('.zone-earlier-cards')) sectionCards.add(el.dataset.cardId);
        } else if (el.dataset.foldedIds) {
          const group = el.dataset.linkedRun ? 'linked:' + el.dataset.linkedRun : '\0older:' + el.closest<HTMLElement>('.zone')!.dataset.zoneId;
          boxes.set(group, box);
          for (const id of JSON.parse(el.dataset.foldedIds) as string[]) if (!foldedInto.has(id)) foldedInto.set(id, group);
        } else obstacles.push(box);
      }
      // A member placed in another zone still has its own visible endpoint.
      for (const id of boxes.keys()) foldedInto.delete(id);
      // Several hidden cards can share an endpoint. Show one marker with all its destinations.
      const visible = new Map<string, { node: SVGGElement; details: string[] }>();
      for (const node of layer.querySelectorAll<SVGGElement>('.link-offboard')) {
        const anchor = foldedInto.get(node.dataset.local!) ?? node.dataset.local!;
        const box = boxes.get(anchor);
        const existing = visible.get(anchor);
        node.style.display = !box || existing ? 'none' : '';
        if (!box) continue;
        const details = node.dataset.details!;
        if (existing) { existing.details.push(details); continue; }
        visible.set(anchor, { node, details: [details] });
        const transform = `translate(${box.x + box.width} ${box.y + Math.min(16, box.height / 2)})`;
        if (node.getAttribute('transform') !== transform) node.setAttribute('transform', transform);
      }
      for (const { node, details } of visible.values()) {
        const label = details.join('\n');
        const title = node.querySelector('title')!;
        if (title.textContent !== label) title.textContent = label;
      }
      // Keep each real edge key for selection and unlinking. Only its visual endpoint changes.
      const routed = lines.map(({ key, from, to }) => ({ key, from: foldedInto.get(from) ?? from, to: foldedInto.get(to) ?? to })).filter(edge => edge.from !== edge.to);
      const geometry = JSON.stringify([routed, [...boxes], obstacles]);
      if (geometry !== previous.current?.geometry) {
        paths = routeLinks(routed, boxes, obstacles);
        previous.current = { geometry, paths };
      }
    }
    const box = (id: string) => {
      if (lines.length) return boxes.get(id) ?? null;
      const el = cardEl(host, id);
      return el ? boxOf(origin, el, k) : null;
    };
    for (const g of layer.querySelectorAll<SVGGElement>('g.link-line')) {
      const c = paths?.get(g.dataset.key!);
      if (!c) { g.style.display = 'none'; continue; }
      g.style.display = '';
      const from = boxes.get(g.dataset.from!), to = boxes.get(g.dataset.to!);
      const adjacent = from && to && Math.abs(from.y - to.y) < Math.min(from.height, to.height) / 2
        && Math.abs(from.x - to.x) <= Math.max(from.width, to.width) + 50;
      g.toggleAttribute('data-distant', !adjacent && sectionCards.has(g.dataset.from!) && sectionCards.has(g.dataset.to!));
      if (g.querySelector('.link-path')?.getAttribute('d') === c.d) continue;
      for (const p of g.querySelectorAll<SVGPathElement>('.link-path, .link-hit')) p.setAttribute('d', c.d);
      g.querySelector('.link-arrow')?.setAttribute('d', c.arrow);
      const dot = g.querySelector('.link-dot');
      dot?.setAttribute('cx', String(c.start.x));
      dot?.setAttribute('cy', String(c.start.y));
      g.querySelector('.link-x')?.setAttribute('transform', `translate(${c.mid.x} ${c.mid.y})`);
    }
    const temp = layer.querySelector<SVGGElement>('g.link-temp');
    if (temp && d) {
      const a = box(d.from);
      const target = d.over ? box(d.over) : null;
      if (a) {
        const c = curve(a, target ?? { x: d.at.x - 1, y: d.at.y - 1, width: 2, height: 2 });
        temp.querySelector('.link-path')?.setAttribute('d', c.d);
        temp.querySelector('.link-arrow')?.setAttribute('d', c.arrow);
      }
    }
    const at = id ? box(id) : null;
    if (p) {
      if (p.hidden !== (at === null)) p.hidden = at === null;
      if (at) p.style.translate = `${at.x + at.width}px ${at.y + at.height / 2}px`;
    }
  }, [board, scale, hovered, lines, markers]);

  // The loop runs the latest paint: one already running would otherwise draw with the state it
  // started under (the port of a card no longer hovered, or none for the one that is).
  const paintNow = useRef(paint);
  paintNow.current = paint;
  const tracking = useRef(false);
  tracking.current = lines.length > 0 || markers.length > 0 || !!hovered || !!drag;
  const kick = useCallback((ms = FOLLOW_MS) => {
    if (!tracking.current) return;
    until.current = Math.max(until.current, performance.now() + ms);
    if (frame.current) return;
    const loop = () => {
      paintNow.current();
      frame.current = tracking.current && performance.now() < until.current ? requestAnimationFrame(loop) : 0;
    };
    frame.current = requestAnimationFrame(loop);
  }, []);
  useImperativeHandle(ref, () => ({ kick }), [kick]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0; }, []);

  // A hover or link edit needs one paint. Canvas explicitly kicks tracking when it starts a glide.
  useLayoutEffect(() => { paint(); });

  // Anything that starts moving on the board (a zone gliding, a card's entrance) is followed too;
  // the card under the pointer gets the port.
  useEffect(() => {
    const host = board.current;
    if (!host) return;
    // Colours, shadows and portrait transitions bubble through the board as the
    // pointer crosses it. Only a card or its container moving changes its endpoints.
    const animate = (e: AnimationEvent) => {
      if (!e.pseudoElement && (e.animationName === 'zone-in' || e.animationName === 'card-in')
        && e.target instanceof Element && e.target.matches('.zone, .card')) kick(700);
    };
    const transition = (e: TransitionEvent) => {
      if (e.pseudoElement || !(e.target instanceof Element)) return;
      if (['translate', 'scale', 'rotate', 'transform', '--earlier-open'].includes(e.propertyName)
        && (e.target.matches('.zone, .card') || e.target.querySelector('.card'))) kick(700);
    };
    const over = (e: PointerEvent) => {
      if (dragRef.current) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.link-port, .link-x')) return;
      const card = target?.closest<HTMLElement>('.card[data-card-id]');
      const id = card?.dataset.cardId ?? null;
      setNear(id);
      setHovered(id !== null && canLink(id) ? id : null);
    };
    const leave = (e: PointerEvent) => {
      const next = e.relatedTarget instanceof Element ? e.relatedTarget : null;
      if (!next || !host.contains(next)) { setHovered(null); setNear(null); }
    };
    const focus = (e: FocusEvent) => setFocused(e.target instanceof Element ? e.target.closest<HTMLElement>('.card')?.dataset.cardId ?? null : null);
    const blur = () => setFocused(null);
    host.addEventListener('focusin', focus);
    host.addEventListener('focusout', blur);
    host.addEventListener('animationstart', animate);
    host.addEventListener('transitionrun', transition);
    host.addEventListener('pointerover', over);
    host.addEventListener('pointerleave', leave);
    return () => {
      host.removeEventListener('focusin', focus);
      host.removeEventListener('focusout', blur);
      host.removeEventListener('animationstart', animate);
      host.removeEventListener('transitionrun', transition);
      host.removeEventListener('pointerover', over);
      host.removeEventListener('pointerleave', leave);
    };
  }, [board, kick, canLink]);

  /** A pointer position on the board. */
  const onBoard = (e: { clientX: number; clientY: number }) => {
    const b = board.current!.getBoundingClientRect();
    const k = scale() || 1;
    return { x: (e.clientX - b.left) / k, y: (e.clientY - b.top) / k };
  };
  const cardUnder = (hit: Element | null, from: string): string | null => {
    const el = hit?.closest<HTMLElement>('.card[data-card-id]');
    const id = el && board.current?.contains(el) ? el.dataset.cardId ?? null : null;
    return id !== null && id !== from ? id : null;
  };

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const from = hovered;
    if (!e.isPrimary || e.button !== 0 || from === null) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setDrag({ from, at: onBoard(e), over: null });
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) setDrag({ from, at: onBoard(ev), over: cardUnder(document.elementFromPoint(ev.clientX, ev.clientY), from) });
    };
    const end = (ev: PointerEvent | null) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      setDrag(null);
      if (!ev) return;
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const to = cardUnder(hit, from);
      if (to !== null) onLink(from, to);
      else if (hit && (hit === board.current?.parentElement || (board.current?.contains(hit) && hit.matches('.board, .zone, .cards, .col')))) {
        onNewSession?.(from, hit.closest<HTMLElement>('.zone')?.dataset.zoneId);
      }
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) end(ev); };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) end(null); };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(null); } };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  };

  // The card a link is dropped on is lit while the line is over it.
  useEffect(() => {
    const host = board.current;
    const id = drag?.over;
    const el = host && id ? cardEl(host, id) : null;
    el?.classList.add('is-link-target');
    return () => el?.classList.remove('is-link-target');
  }, [board, drag?.over]);

  const portName = hovered ? nameOf(hovered) : '';
  return (
    <>
      <svg ref={svg} className={`links${drag ? ' is-linking' : ''}`} width="1" height="1" aria-hidden={!markers.length && lines.length === 0 && !drag ? true : undefined}>
        {lines.map((l) => {
          const label = `${nameOf(l.to)} runs after ${nameOf(l.from)}`;
          return (
            <g key={l.key} className={`link-line is-${l.state}${(l.from === near || l.to === near || l.from === focused || l.to === focused) ? ' is-near' : ''}`} data-key={l.key} data-from={l.from} data-to={l.to} data-state={l.state} data-run={l.runId}>
              <title>{label}</title>
              <path className="link-hit" />
              <path className="link-path" />
              <path className="link-arrow" />
              <circle className="link-dot" r="2.25" />
              <g className="link-x" role="button" tabIndex={0} aria-label={`Remove the link: ${label}`} data-no-pan=""
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onUnlink(l.from, l.to)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onUnlink(l.from, l.to); } }}>
                <circle r="9" />
                <path d="M-3 -3L3 3M3 -3L-3 3" />
              </g>
            </g>
          );
        })}
        {markers.map(({ id, details }) => <g key={id} className="link-offboard" role="img"
          data-local={id} data-details={details.join('\n')}>
          <title>{details.join('\n')}</title><circle r="8" /><path d="M-3 3l6-6m-5 0h5v5" />
        </g>)}
        {drag && <g className="link-temp"><path className="link-path" /><path className="link-arrow" /></g>}
      </svg>
      <button
        ref={port}
        type="button"
        className={`link-port${drag ? ' is-held' : ''}`}
        hidden
        data-no-pan=""
        tabIndex={-1}
        aria-label={portName ? `Drag onto a card or empty canvas to run a session after ${portName}` : 'Link'}
        title={portName ? `Drag onto a card to link it, or empty canvas to create a session after “${portName}”` : undefined}
        onPointerDown={startDrag}
        onClick={(e) => e.stopPropagation()}
      />
    </>
  );
}
