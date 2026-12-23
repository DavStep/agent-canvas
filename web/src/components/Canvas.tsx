import { projectDraftId } from '../agent/agent.ts';
import { useSlotSettings } from '../canvas/slotSettings.ts';
import { useWorkflowSteps } from '../workflows/store.ts';
import { boardInfraTasks } from '../canvas/boardInfraTasks.ts';
import { useScopePaint } from '../canvas/useScopePaint.ts';
import { ZoneFocus } from '../canvas/zoneFocus.ts';
import { ZONE_CONTENT_TOP } from '../../../shared/zoneSize.ts';
// The desk: zones at their layout positions on one board that pans and zooms. Zones move by
// their label, cards move between zones, and zones without a position are placed and saved.
import type { BoardPlan } from '../../../shared/plans.ts';
import { boardPlanViews, PLAN_CLOCK_MS } from '../plans/boardPlans.ts';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type FocusEvent, type PointerEvent } from 'react';
import type { Layout, LayoutOp, SessionView, ZoneLayout } from '../../../shared/types.ts';
import type { SearchHits } from './JumpBox.tsx';
import { groupByZone, type ZoneActivity } from '../canvas/zoneActivity.ts';
import { createCardGlide, refreshQuiet } from '../canvas/cardGlide.ts';
import { trackDrag, type ZoneRect } from '../canvas/drag.ts';
import { placeZones, rowWidthFor } from '../canvas/placeZones.ts';
import { resolveOverlaps, type ZoneBox } from '../canvas/resolveOverlaps.ts';
import { arrangeMoves } from '../canvas/arrangeZones.ts';
import { tidyMoves, tidyOps, type PackingMode, type ZoneMove } from '../canvas/tidyZones.ts';
import { readSnap, snapToGrid, useSnap } from '../canvas/snap.ts';
import { useElementMap } from '../canvas/useElementMap.ts';
import { zoneFolder } from '../newSession/form.ts';
import { boardScale } from '../agent/boardGlobes.ts';
import { exposedLeft, type DOMRectLike, type PanZoom } from '../canvas/usePanZoom.ts';
import { Zone, type BoardTile } from './Zone.tsx';
import { ZoneMenu } from './ZoneMenu.tsx';
import { focusedBounds, freeItemRects, itemRect, dragZoneAt, gridBounds, gridPlace, zoneOffset } from '../board/geometry.ts';
import { moveBoardItem } from '../board/moveBoardItem.ts';
import type { MoveTile, ZoneItem } from '../board/ZoneItems.tsx';
import { COLUMN_GAP, COLUMN_STEP, COLUMN_W } from '../../../shared/cardSlots.ts';
import { holdItem } from '../canvas/dragItem.ts';
import { itemLive } from '../board/itemLive.ts';
import type { CardFrame, ZoneSlots } from '../../../shared/cardSlots.ts';
import type { RunView } from '../../../shared/runs.ts';
import { CanvasLinks } from '../links/CanvasLinks.tsx';
import type { ConnectorsHandle } from '../links/Connectors.tsx';
import { runOp } from '../bridge.ts';
import { boardGrouping, memberOf, parentSlots } from '../links/boardGrouping.ts';
import { LinkedBoardView } from '../links/LinkedBoard.tsx';
import { toggleChoice, type Conversations } from '../canvas/conversations.ts';
import { cardWaits, linesOf } from '../links/links.ts';

/** First placement waits this long after the last size change, so it saves settled sizes. */
const SETTLE_MS = 300;

type Size = { w: number; h: number };
type Point = { x: number; y: number };

/** Something the page asked the view to show; done once the target is on the board. */
export type ViewRequest = { kind: 'fit' } | { kind: 'tidy'; mode: PackingMode } | { kind: 'zone'; id: string } | { kind: 'card'; id: string; /** false: travel there, leave focus be. */ focus?: boolean } | { kind: 'item'; id: string };

type Drag =
  | { kind: 'zone'; id: string }
  | { kind: 'card'; id: string; from: string; over: string | null };

export interface CanvasProps {
  conversations?: Conversations;
  groups: ReturnType<typeof zonesWithCards>;
  sessions: SessionView[];
  layout: Layout;
  selectedId: string | null;
  now: number;
  onSelect(id: string, trigger: HTMLElement, keyboard: boolean): void;
  /** Sends a layout op to the reader; the layout passed in already shows it. */
  onArchive(id: string, title: string): void;
  onLayoutOp(op: LayoutOp): Promise<void>;
  /** A zone label's "+": a new session in that zone's folder. Shown for zones that have one. */
  onNewSession?(zone: ZoneLayout): void;
  onNewLinkedSession?(from: string, zoneId?: string): void;
  /** A zone label's Files button: the project explorer on that zone's folder. Shown for zones that have one. */
  onExplore?(zone: ZoneLayout): void;
  /** The zone whose explorer is open. */
  exploringId?: string | null;
  boardPreviews?(zone: ZoneLayout): ReactNode;
  /** The open board preview, for the zone it belongs to. */
  boardTile?(zone: ZoneLayout): BoardTile | null;
  projectChats?: Record<string, string>;
  /** Each project's other orchestrator conversations, by folder (OrchestratorCard). */
  orchestratorBoxes?: Record<string, import('./OrchestratorCard.tsx').OrchestratorBox[]>;
  view: PanZoom;
  request: ViewRequest | null;
  onRequestDone(): void;
  /** When the snapshot being drawn was made; a request whose target is missing waits for one more. */
  generatedAt: number;
  /** A tidy request moved these zones (never called when nothing moved), for an undo. */
  onTidied?(moves: ZoneMove[], mode: PackingMode): void;
  /** The search box's matches: lit, with everything else dimmed, while a query is typed. */
  search?: SearchHits | null;
  /** Images kept in a zone (web/src/board): the zone's cards flow around them. */
  zoneItems?(zone: ZoneLayout): readonly ZoneItem[];
  /** Images free on the board, drawn above the zones. */
  freeItems?: ReactNode;
  /** The zone an image dragged in from outside (or from the explorer) would land in. */
  dropZone?: string | null;
  /** Where each zone's cards sit (web/src/canvas/useCardSlots.ts); without it cards stack as before. */
  cardSlots?(zoneId: string): ZoneSlots | undefined;
  /** A zone's Tidy (its label or its menu): cards re-ordered by recent activity. */
  onTidyZone?(zoneId: string): void;
  /** A card dropped in a zone at column `col`, before card `before` (null: the column's end). */
  onPlaceCard?(zoneId: string, cardId: string, col: number, before: string | null, frame?: CardFrame): void;
  onFrameCard?(zoneId: string, id: string, frame: CardFrame): void;
  /** Queued runs and their links ("B runs after A", web/src/links): lines, waiting cards, planned cards. */
  runs?: RunView[];
  /** Each agent's plan (shared/plans.ts): a checklist on its orchestrator's card. */
  plans?: BoardPlan[];
  /** The version of the app this Mac runs (an installed build): install steps read against it. */
  workerAssignments?: import('../../../shared/types.ts').WorkerAssignment[];
  appVersion?: string;
}

/** The slot under a screen point in a zone's columns, for a dropped card: the column nearest the
    point (one past the last when the point is right of it) and the card it goes before. */
export function slotAt(zone: HTMLElement, x: number, y: number, dragged: string): { col: number; before: string | null } {
  const cols = [...zone.querySelectorAll<HTMLElement>(':scope > .cards > .col')];
  if (cols.length === 0) return { col: 0, before: null };
  const area = zone.querySelector<HTMLElement>(':scope > .cards')!;
  const r = area.getBoundingClientRect();
  const scale = zone.getBoundingClientRect().width / zone.offsetWidth;
  const col = Math.max(0, Math.min(cols.length, Math.floor(((x - r.left) / scale + COLUMN_GAP / 2) / COLUMN_STEP)));
  let before: string | null = null;
  for (const card of cols[col]?.querySelectorAll<HTMLElement>(':scope > .card[data-card-id]:not(.project-chat-card)') ?? []) {
    if (card.dataset.cardId === dragged) continue;
    const r = card.getBoundingClientRect();
    if (y < r.top + r.height / 2) { before = card.dataset.cardId!; break; }
  }
  return { col, before };
}

/** Board units kept free above a working zone when the board is fitted, so its tab (app.css, `.zone-working`)
    clears the top bar at every step of its size. */
const TAB_ROOM = 36;

/** Zones to draw, each with its cards in the given order. Folder zones without sessions are hidden,
    and so are removed ones until one of their sessions comes back. A folder zone that knows its
    folder on disk (`path`: the canvas agent made it) is drawn empty, as a custom zone is, so it is
    there before its first session; removing it takes it off like any other. */
export function zonesWithCards(sessions: SessionView[], layout: Layout, savedZoneIds?: ReadonlySet<string>, activity?: ZoneActivity): { zone: ZoneLayout; cards: SessionView[] }[] {
  const cards = sessions === activity?.sessions ? activity.sessionsByZone : groupByZone(sessions, layout);
  // A secondary profile can be the only session in a folder. Draw its zone
  // even though it belongs under the project orchestrator instead of on a separate tile.
  const members = activity && cards !== activity.sessionsByZone
    ? new Map([...activity.sessionsByZone, ...cards]) : cards;
  const zones = layout.zones.filter((z) => z.kind === 'custom' || members.has(z.id) || ((z.path !== undefined || savedZoneIds?.has(z.id)) && z.hiddenAt === undefined));
  // A session whose folder zone the reader has not created yet still gets a (quiet) zone.
  const drawnIds = new Set(zones.map((z) => z.id));
  for (const [id, list] of members) {
    if (drawnIds.has(id)) continue;
    const folder = list[0]!.folder;
    zones.push({ id, name: folder === '' ? 'No folder' : folder, kind: 'folder', folder, x: null, y: null, hueIndex: 6 });
  }
  return zones.map((zone) => ({ zone, cards: cards.get(zone.id) ?? [] }));
}

/** Whether a zone or card request's target is among the zones drawn. */
export function hasTarget(request: { kind: 'zone' | 'card'; id: string }, groups: { zone: ZoneLayout; cards: SessionView[] }[]): boolean {
  return request.kind === 'zone'
    ? groups.some((g) => g.zone.id === request.id)
    : groups.some((g) => g.cards.some((s) => s.id === request.id));
}

/** A request whose target was missing, and the snapshot it was first missing from. */
export type MissingTarget = { request: ViewRequest; generatedAt: number } | null;

/**
 * A request whose target is not drawn waits for the next snapshot (it may bring the target);
 * if the target is still missing once that snapshot has rendered, the request is dropped, so it
 * never fires later when an unrelated change brings the target back.
 */
export function checkMissing(request: ViewRequest, generatedAt: number, missing: MissingTarget): { drop: boolean; missing: MissingTarget } {
  if (missing?.request !== request) return { drop: false, missing: { request, generatedAt } };
  return missing.generatedAt === generatedAt ? { drop: false, missing } : { drop: true, missing: null };
}

export function Canvas({ conversations, groups: allGroups, sessions, layout, selectedId, now, onSelect, onArchive, onLayoutOp, onNewSession, onNewLinkedSession, onExplore, exploringId = null, boardPreviews, boardTile, projectChats, orchestratorBoxes, view, request, onRequestDone, generatedAt, onTidied, search, zoneItems, freeItems, dropZone = null, cardSlots, onTidyZone, onPlaceCard, onFrameCard, runs, plans, workerAssignments, appVersion }: CanvasProps) {
  const scope = useContext(ZoneFocus);
  const focus = scope?.current ?? null;
  const groups = useMemo(() => focus ? [focus] : allGroups, [allGroups, focus]);
  const scopeId = focus?.zone.id ?? null;
  // Tidy on a grouped zone sorts it afresh. Otherwise a chat moves only when its pin or state
  // changes (conversationSections), not when the window regains focus.
  const [zoneOrderVersions, setZoneOrderVersions] = useState<Record<string, number>>({});
  const sectionLinks = useMemo(() => linesOf(runs?.filter(r => !r.board)), [runs]);
  const sectioned = (id: string) => !!conversations && !conversations.manualZones.includes(id);
  const tidy = (id: string) => {
    if (sectioned(id)) setZoneOrderVersions(prev => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
    else onTidyZone?.(id);
  };
  const [visit, setVisit] = useState<{ id: string; scope: string | null; camera: PanZoom['transform'] } | null>(null);
  const [boardError, setBoardError] = useState('');
  const grouping = useMemo(() => boardGrouping(runs, allGroups), [runs, allGroups]);
  const opened = visit?.scope === scopeId ? grouping.boards.get(visit.id) : undefined;
  const openBoard = (id: string) => {
    // Finish pending wheel deltas and stop Fit before covering the parent. Navigating
    // directly between members keeps the original return point.
    view.hold();
    setBoardError('');
    setVisit({ id, scope: scopeId, camera: opened && visit ? visit.camera : { ...view.transform } });
  };
  const changeBoard = (op: Parameters<typeof runOp>[0]) => {
    setBoardError('');
    return runOp(op).catch((error: Error) => setBoardError(error.message));
  };
  const closeBoard = useCallback(() => setVisit(null), []);
  const waits = useMemo(() => cardWaits(runs), [runs]);
  const planClock = Math.floor(now / PLAN_CLOCK_MS);
  const planCards = useMemo(() => boardPlanViews({ sessions, runs, plans, workerAssignments, ...(appVersion ? { appVersion } : {}) }, planClock * PLAN_CLOCK_MS), [sessions, runs, plans, workerAssignments, appVersion, planClock]);
  const { hideFinishedInfra } = useSlotSettings();
  const workflowSteps = useWorkflowSteps();
  const infraTasks = useMemo(() => boardInfraTasks(sessions, planCards, waits, workflowSteps, hideFinishedInfra, conversations, appVersion),
    [sessions, planCards, waits, workflowSteps, hideFinishedInfra, conversations, appVersion]);
  const outside = useMemo(() => {
    if (!focus) return undefined;
    return new Map(allGroups.filter(g => g.zone.id !== focus.zone.id)
      .flatMap(g => [projectDraftId(g.zone.id), ...g.cards.filter(s => !infraTasks.get(s.id)?.folded).map(s => s.id)].map(id => [id, g.zone.name] as const)));
  }, [focus, allGroups, infraTasks]);
  const links = useRef<ConnectorsHandle>(null);
  const [sizes, setSizes] = useState<Map<string, Size>>(new Map());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const board = useRef<HTMLDivElement>(null);
  const snap = useSnap();

  useLayoutEffect(() => view.watch(({ x, y, k }) => {
    if (board.current) {
      board.current.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      // At minimum zoom the 16px marks would be under five pixels across.
      board.current.toggleAttribute('data-distant', k < 0.5);
      // The working tabs grow in steps as the board recedes. Written only when a step is crossed:
      // a property set on every zoom frame would restyle every card.
      const step = k >= 0.85 ? '0' : k >= 0.62 ? '1' : k >= 0.45 ? '2' : '3';
      if (board.current.dataset.tabStep !== step) board.current.dataset.tabStep = step;
    }
    // The board's globes pick their picture from the size they have on the screen (agent/boardGlobes.ts).
    boardScale(k);
  }), [view.watch]);

  // Bare content and its overview shell have different sizes. Keep the measured
  // overview boxes while distant zones are unmounted so returning preserves their slots.
  const overviewSizes = useRef(new Map<string, Size>());
  const measure = () => {
    const next = new Map<string, Size>();
    for (const [id, el] of zoneEls.els) {
      const size = { w: el.offsetWidth, h: el.offsetHeight };
      next.set(id, size);
      if (!el.classList.contains('is-bare')) overviewSizes.current.set(id, size);
    }
    setSizes((prev) => {
      const same = prev.size === next.size
        && [...next].every(([id, s]) => prev.get(id)?.w === s.w && prev.get(id)?.h === s.h);
      return same ? prev : next;
    });
  };
  // Zones coming and going, and zones re-rendering (a card arriving), are measured before the
  // browser paints; any other growth or shrinking (fonts, text) is seen by the observer.
  const zoneEls = useElementMap(measure, true);
  const paint = useScopePaint(scopeId, allGroups, zoneEls.els, board, !!request);
  const paintedGroups = focus && !paint.leaving.size ? groups : allGroups;
  useLayoutEffect(measure, [groups.map((g) => g.zone.id).join('\n')]);
  // Fonts arriving reflow every card at once; measure then too, not only when the observer reports.
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => { if (live) measure(); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const ids = new Set(allGroups.map(g => g.zone.id));
    for (const id of overviewSizes.current.keys()) if (!ids.has(id)) overviewSizes.current.delete(id);
  }, [allGroups]);
  const layoutSizes = focus ? sizes : overviewSizes.current;
  const zones = groups.map((g) => g.zone);
  // Saved positions are drawn as saved unless a zone has grown into another: then the lower zone
  // is drawn further down (resolveOverlaps). That is display only; nothing here is ever saved,
  // so a zone that shrinks again lets its neighbours return by themselves. A zone being dragged
  // counts at its saved position until release, so the others stay where they are meanwhile.
  const savedBoxes: ZoneBox[] = [];
  for (const z of zones) {
    const s = layoutSizes.get(z.id);
    if (z.x !== null && z.y !== null && s) savedBoxes.push({ id: z.id, x: z.x, y: z.y, w: s.w, h: s.h });
  }
  const shown = resolveOverlaps(savedBoxes);
  // Zones without a saved position are placed in memory below the zones as drawn, then saved (below).
  // Packed to the canvas's shape, read from the DOM of the last render (no zone is measured before one).
  const workspace = board.current?.parentElement;
  const needsPlacement = zones.some(z => z.x === null || z.y === null);
  const aspect = needsPlacement && workspace && workspace.clientHeight > 0 ? workspace.clientWidth / workspace.clientHeight : 16 / 9;
  const placed = placeZones(
    zones.map((z) => ({ ...z, ...shown.get(z.id) })), layoutSizes, rowWidthFor(zones, layoutSizes, aspect),
  );
  const drawn = placed.size === 0 ? shown : resolveOverlaps([
    ...savedBoxes,
    ...[...placed].map(([id, p]) => ({ id, ...p, w: layoutSizes.get(id)!.w, h: layoutSizes.get(id)!.h })),
  ]);
  const frozen = useRef<Map<string, Point | null> | null>(null);
  const at = frozen.current ?? new Map<string, Point | null>(zones.map((z) => [
    z.id,
    drawn.get(z.id) ?? (z.x !== null && z.y !== null ? { x: z.x, y: z.y } : null),
  ]));
  const allPositions = useRef(new Map<string, Point | null>());
  if (!focus) allPositions.current = at;
  else if (!frozen.current) {
    const id = focus.zone.id;
    const p = allPositions.current.get(id) ?? at.get(id) ?? { x: 0, y: 0 };
    allPositions.current.set(id, p);
    at.set(id, { x: p.x + 16, y: p.y + ZONE_CONTENT_TOP });
  }
  const rects: ZoneRect[] = [];
  for (const z of zones) {
    const p = at.get(z.id);
    const s = layoutSizes.get(z.id);
    if (p && s) rects.push({ id: z.id, x: p.x, y: p.y, width: s.w, height: s.h });
  }

  // Cards that stay on the canvas glide to their new slot (a new column, another zone) instead
  // of arriving again; run after every render of the canvas or of a zone, before the paint.
  const cardGlide = useRef<ReturnType<typeof createCardGlide>>(null);
  useEffect(() => { setMenu(null); }, [scopeId]);
  const glideScope = useRef(scopeId);
  if (glideScope.current !== scopeId) {
    glideScope.current = scopeId;
    cardGlide.current = null;
  }
  cardGlide.current ??= createCardGlide();
  const positions = useRef(at);
  positions.current = at;
  useLayoutEffect(() => {
    const el = board.current!;
    const lift = () => { frozen.current = positions.current; };
    const release = () => { frozen.current = null; };
    el.addEventListener('board-item-lift', lift);
    el.addEventListener('board-item-release', release);
    return () => {
      el.removeEventListener('board-item-lift', lift);
      el.removeEventListener('board-item-release', release);
    };
  }, []);
  const heldCard = useRef<(Point & { id: string }) | null>(null);
  const heldZone = useRef<(Point & { id: string }) | null>(null);
  useLayoutEffect(() => {
    // An incoming layout update can write a new resting position while the label is held.
    const held = heldZone.current;
    const el = held && zoneEls.els.get(held.id);
    if (el) el.style.translate = `${held.x}px ${held.y}px`;
  });
  // A single commit can restack many zones. Read their final slots together before paint.
  const glidePending = useRef(false);
  const glideCards = useCallback(() => {
    if (glidePending.current) return;
    glidePending.current = true;
    queueMicrotask(() => {
      glidePending.current = false;
      if (board.current) cardGlide.current!.run(board.current, positions.current, heldCard.current);
      // The lines between linked cards follow the glides.
      links.current?.kick();
    });
  }, []);
  // A snapshot can replace every object without moving any zone. Children report
  // card layout changes separately, including changes from their ResizeObservers.
  useLayoutEffect(() => {
    // A moved card can leave its quieted state without moving a second time.
    for (const el of board.current?.querySelectorAll<HTMLElement>('[data-quiet]') ?? []) refreshQuiet(el);
  });
  const zonePositions = JSON.stringify([...at]);
  useLayoutEffect(glideCards, [zonePositions, drag, scopeId, glideCards]);

  // First placement: once sizes have settled, save each placed zone with one moveZone op.
  // Zones the reader has not created yet are left in memory until it does.
  const saved = useRef(new Set<string>());
  const toSave = layout.zones.filter((z) => (z.x === null || z.y === null) && placed.has(z.id) && !saved.current.has(z.id));
  const saveKey = JSON.stringify([toSave.map((z) => [z.id, placed.get(z.id)]), [...sizes]]);
  useEffect(() => {
    if (focus || toSave.length === 0) return;
    const timer = setTimeout(() => {
      for (const z of toSave) {
        const p = placed.get(z.id)!;
        saved.current.add(z.id);
        onLayoutOp({ type: 'moveZone', id: z.id, x: Math.round(p.x), y: Math.round(p.y) })
          .catch(() => saved.current.delete(z.id));
      }
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [saveKey, scopeId]);

  const withTabs = (all: ZoneRect[]) => all.map(r => scope?.activity.workingByZone.has(r.id) ? { ...r, y: r.y - TAB_ROOM, height: r.height + TAB_ROOM } : r);

  // With no remembered view the page frames the board itself (at most 100%) until the owner moves it.
  const rectsKey = JSON.stringify(rects);
  // A chat docked beside the board narrows it for a while. A board framed at its full width keeps
  // that framing when a zone changes size meanwhile (a card gaining a row), so closing the chat
  // returns to the same canvas; a board first drawn beside a docked chat frames as it settles.
  const framedDocked = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (focus || !view.pristine || rects.length === 0) return;
    const docked = Boolean(board.current?.closest('.has-panel'));
    if (docked && framedDocked.current === false) return;
    framedDocked.current = docked;
    view.frame(rects);
  }, [rectsKey, view.pristine]);

  const framedScope = useRef<string | null>(null);
  const overviewCamera = useRef<typeof view.transform | null>(null);
  const sawOverview = useRef(false);
  useLayoutEffect(() => {
    if (scopeId === framedScope.current) {
      if (!scopeId && rects.length) sawOverview.current = true;
      return;
    }
    if (scopeId) {
      const rect = rects.find(r => r.id === scopeId);
      const el = zoneEls.els.get(scopeId);
      if (!rect || !el || !el.offsetWidth) return;
      // Re-entering while returning to the overview keeps the original destination.
      if (!framedScope.current && sawOverview.current && view.destination !== overviewCamera.current) {
        overviewCamera.current = { ...view.transform };
      }
      view.fit([focusedBounds(el, { ...rect, width: el.offsetWidth, height: el.offsetHeight })], 1);
    } else if (overviewCamera.current) {
      view.glideTo(overviewCamera.current);
    } else {
      if (rects.length !== groups.length) return;
      view.fit(withTabs(rects));
    }
    framedScope.current = scopeId;
  }, [scopeId, rectsKey]);

  // Restore only after React has removed inert. A new scope or explicit jump
  // supersedes Back. Forget a removed group so it cannot reopen on a later snapshot.
  const returning = useRef<typeof visit>(null);
  useLayoutEffect(() => {
    const origin = returning.current;
    returning.current = opened ? visit : null;
    if (opened) return;
    if (visit) setVisit(null);
    if (!origin || origin.scope !== scopeId || request) return;
    view.hold();
    const { x, y, k } = view.transform;
    if (x !== origin.camera.x || y !== origin.camera.y || k !== origin.camera.k) view.glideTo(origin.camera);
    const group = board.current?.querySelector<HTMLButtonElement>(`[data-linked-run="${CSS.escape(origin.id)}"]`);
    const target = group ?? board.current?.closest('.board-shell')?.querySelector<HTMLElement>('button.board-zone-picker');
    target?.focus({ preventScroll: true });
  }, [visit, opened, scopeId, request, view]);

  // The canvas rect of a card: its zone's position plus where it sits inside the zone.
  const cardRect = (id: string): DOMRectLike | null => {
    const el = board.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)
      ?? [...(board.current?.querySelectorAll<HTMLElement>('[data-finished-ids]') ?? [])].find(row =>
        (JSON.parse(row.dataset.finishedIds!) as string[]).includes(id));
    const zoneId = el?.closest<HTMLElement>('.zone')?.dataset.zoneId;
    const zone = zoneId === undefined ? undefined : rects.find((r) => r.id === zoneId);
    if (!el || !zone) return null;
    const offset = zoneOffset(el);
    return { x: zone.x + offset.x, y: zone.y + offset.y, width: el.offsetWidth, height: el.offsetHeight };
  };

  // Requests wait until their target is measured and placed: a zone just created, say.
  const missing = useRef<MissingTarget>(null);
  useLayoutEffect(() => {
    if (request === null) return;
    if (request.kind === 'card') {
      const owner = opened && memberOf(opened, request.id) ? opened : grouping.folded.get(request.id);
      if (owner) {
        if (opened?.id !== owner.id) { openBoard(owner.id); return; }
        const card = board.current?.parentElement?.querySelector<HTMLElement>(`.linked-view [data-card-id="${CSS.escape(request.id)}"]`);
        card?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        if (request.focus !== false) card?.focus({ preventScroll: true });
        onRequestDone(); return;
      }
    }
    if (opened) { closeBoard(); return; }
    if (request.kind === 'fit') {
      const tile = board.current?.parentElement?.querySelector<HTMLElement>('.pv-canvas');
      const zone = scopeId && zoneEls.els.get(scopeId);
      const areas = zone ? rects.map(r => focusedBounds(zone, r)) : withTabs(rects);
      const withTile = tile ? [...areas, { x: Number(tile.dataset.boardX), y: Number(tile.dataset.boardY), width: tile.offsetWidth, height: tile.offsetHeight }] : areas;
      const bounds = board.current ? [...withTile, ...freeItemRects(board.current, view.transform.k)] : withTile;
      if (bounds.length > 0) view.fit(bounds, focus ? 1 : undefined);
      onRequestDone();
      return;
    }
    if (request.kind === 'tidy') {
      if (focus && request.mode === 'arrange') { onRequestDone(); return; }
      if (focus) { scope?.choose(null); return; }
      if (rects.length !== groups.length) return;
      onRequestDone();
      const boxes = rects.map((r) => ({ id: r.id, x: r.x, y: r.y, w: r.width, h: r.height }));
      const saved = new Map(zones.map((z) => [z.id, z.x !== null && z.y !== null ? { x: z.x, y: z.y } : null]));
      const availableWidth = workspace && workspace.getBoundingClientRect().right - exposedLeft(workspace);
      const boardAspect = availableWidth && workspace?.clientHeight ? availableWidth / workspace.clientHeight : aspect;
      const arrangeGap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zone-arrange-gap')) || 64;
      const moves = request.mode === 'tidy' ? tidyMoves(boxes, saved, aspect) : arrangeMoves(
        boxes, groups, saved, boardAspect, arrangeGap, conversations, sectionLinks,
      );
      for (const op of tidyOps(moves)) onLayoutOp(op).catch(() => setBoardError('Could not save a zone position.'));
      if (moves.length) {
        onTidied?.(moves, request.mode);
      } else if (request.mode === 'tidy') return;
      if (!rects.length) return;
      const to = new Map(moves.map((m) => [m.id, m.to]));
      view.fit(withTabs(rects.map((r) => ({ ...r, ...to.get(r.id) }))));
      return;
    }
    if (request.kind === 'item') {
      const rect = board.current && itemRect(board.current, request.id, view.transform.k);
      if (rect) {
        view.centerOn(rect);
        board.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(request.id)}"]`)?.focus({ preventScroll: true });
      }
      onRequestDone();
      return;
    }
    if (focus && !hasTarget(request, groups)) {
      const target = allGroups.find(g => request.kind === 'zone' ? g.zone.id === request.id : g.cards.some(s => s.id === request.id));
      if (target) { scope?.choose(target.zone.id); return; }
    }
    if (!hasTarget(request, groups)) {
      const next = checkMissing(request, generatedAt, missing.current);
      missing.current = next.missing;
      if (next.drop) onRequestDone();
      return;
    }
    missing.current = null;
    const rect = request.kind === 'zone' ? rects.find((r) => r.id === request.id) : cardRect(request.id);
    if (!rect) return;
    // Opened from the Needs you strip (focus: false): the view travels only to a card out of
    // sight; a card already in view stays exactly where the owner sees it.
    const cardEl = request.kind === 'card' && request.focus === false
      ? board.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(request.id)}"]`) : null;
    const box = board.current?.parentElement?.getBoundingClientRect();
    const seen = cardEl && box ? cardEl.getBoundingClientRect() : null;
    const inView = seen && box && seen.left >= box.left && seen.right <= box.right && seen.top >= box.top && seen.bottom <= box.bottom;
    if (!inView) view.centerOn(rect);
    if (request.kind === 'card' && request.focus !== false) {
      board.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(request.id)}"]`)?.focus({ preventScroll: true });
    }
    onRequestDone();
  });

  // A card or zone label reached by keyboard that is out of view is brought to the middle
  // (a click never moves the view).
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const el = e.target;
    const workspace = board.current?.parentElement;
    if (!(el instanceof HTMLElement) || !el.matches(':focus-visible') || !workspace) return;
    const r = el.getBoundingClientRect();
    const w = workspace.getBoundingClientRect();
    if (r.left >= exposedLeft(workspace, w) && r.right <= w.right && r.top >= w.top && r.bottom <= w.bottom) return;
    const zoneId = el.closest<HTMLElement>('.zone')?.dataset.zoneId;
    if (el.dataset.resizeCard && board.current) {
      const point = board.current.getBoundingClientRect();
      const { k } = view.transform;
      view.centerOn({ x: (r.left - point.left) / k, y: (r.top - point.top) / k, width: r.width / k, height: r.height / k });
      return;
    }
    const rect = el.dataset.cardId ? cardRect(el.dataset.cardId ?? '')
      : el.matches('.zone-label, .zone-resize') ? rects.find((z) => z.id === zoneId) : undefined;
    if (rect) view.centerOn(rect);
  };

  const startZoneDrag = (zone: ZoneLayout, e: PointerEvent<HTMLElement>) => {
    const start = at.get(zone.id);
    const el = zoneEls.els.get(zone.id);
    if (e.button !== 0 || !start || !el) return;
    const { k } = view.transform;
    // Snapping is read once per drag, so a switch flipped mid-drag waits for the next one.
    const round = readSnap() ? snapToGrid : Math.round;
    const to = (dx: number, dy: number) => ({ x: round(start.x + dx / k), y: round(start.y + dy / k) });
    const release = () => {
      heldZone.current = null;
      const rest = positions.current.get(zone.id) ?? start;
      el.style.translate = `${rest.x}px ${rest.y}px`;
      setDrag(null);
    };
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true,
      onMove: (dx, dy) => {
        if (!heldZone.current) { view.hold(); setDrag({ kind: 'zone', id: zone.id }); }
        const point = to(dx, dy);
        heldZone.current = { id: zone.id, ...point };
        el.style.translate = `${point.x}px ${point.y}px`;
        links.current?.kick(0);
      },
      onDrop: (dx, dy) => {
        release();
        onLayoutOp({ type: 'moveZone', id: zone.id, ...to(dx, dy) }).catch(() => {});
      },
      onCancel: release,
    });
  };

  // Generated tiles and open threads normally follow the grid or their source.
  // Dragging their heading back inside restores that automatic placement.
  const moveTile: MoveTile = (item, el, e) => {
    const ws = board.current?.closest<HTMLElement>('.workspace');
    if (!scopeId || !ws || e.button !== 0) return;
    e.preventDefault();
    moveBoardItem(e.nativeEvent, e.target as Element, el, ws, view, {
      id: item.id, home: scopeId, width: item.width, height: el.offsetHeight || item.height,
      createGhost: () => el.cloneNode(false) as HTMLElement,
      onPlace: place => {
        el.style.translate = '';
        if (place.zone !== scopeId) return;
        if (item.onPlace) { item.onPlace(place); return; }
        // Generated content owns its dimensions. Only its location is manual.
        onFrameCard?.(scopeId, item.id, { left: place.left!, top: place.top, outside: place.outside,
          width: COLUMN_W, height: 0, ...(!place.outside && { sizeOnly: true }) });
      },
    });
  };

  const startCardDrag = (id: string, session: SessionView | undefined, from: string, e: PointerEvent<HTMLElement>) => {
    const root = board.current;
    if (e.button !== 0 || !root || (!session && !focus)) return;
    const grid = gridBounds(root);
    const el = e.currentTarget;
    const targetAt = dragZoneAt(root, view.transform.k);
    const rest = { left: el.offsetLeft, top: el.offsetTop };
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const home = groups.find(g => g.zone.id === from)!.zone;
    const attached = zoneItems?.(home)?.filter(tile => tile.beside && tile.beside === el.dataset.cardId)
      .map(({ id: noteId, width, height }) => ({ id: noteId, width, height, beside: id, col: 0, top: 0 }));
    const savedHeight = cardSlots?.(from)?.frames?.[id]?.height ?? 0;
    let target: HTMLElement | null = null;
    let over: string | null = from;
    const release = () => {
      itemLive.set(null);
      el.style.translate = '';
      heldCard.current = null;
      setDrag(null);
    };
    holdItem(e.nativeEvent, el, el, {
      board: root, view,
      onLift: () => setDrag({ kind: 'card', id, from, over: null }),
      onFrame: ({ event, zoom, grip }) => {
        target = targetAt(event.clientX, event.clientY, zoom);
        const next = target?.dataset.zoneId ?? null;
        if (next !== over) setDrag({ kind: 'card', id, from, over: next === from ? null : next });
        over = next;
        const r = target?.querySelector(':scope > .cards')?.getBoundingClientRect();
        itemLive.set({ id, home: from, rest, attached, over: over && r ? {
          place: gridPlace(over, (event.clientX - r.left) / zoom - grip.x, (event.clientY - r.top) / zoom - grip.y, grid), width, height,
        } : null });
        heldCard.current = { id: el.dataset.cardId ?? id, x: 0, y: 0 };
        links.current?.kick(0);
      },
      onDrop: ({ event }) => {
        const requested = itemLive.get()?.over;
        const slot = target && slotAt(target, event.clientX, event.clientY, id);
        const offset = el.style.translate.split(' ').map(parseFloat);
        cardGlide.current?.releasedAt(el.dataset.cardId ?? id, offset[0] || 0, offset[1] || 0);
        release();
        if (!over || !requested || !slot) return;
        const { left, top, outside } = requested.place;
        const frame = { left: left!, top, outside, width, height: savedHeight };
        // Moving outside keeps the original column and the zone’s ordering mode.
        // Project and linked cards have no assignable session and return to their normal slot.
        if (outside || !session || (grid && sectioned(over) && cardSlots?.(from)?.frames?.[id]?.outside)) {
          onFrameCard?.(over, id, outside ? frame : { ...frame, sizeOnly: true });
          return;
        }

        if (over !== from) onLayoutOp({ type: 'assign', sessionId: id,
          zoneId: over === `folder:${session.folder}` ? null : over }).catch(() => {});
        const heading = target && [...target.querySelectorAll<HTMLElement>('[data-section]')].find(el => {
          if (el.closest('[inert]')) return false;
          const r = el.getBoundingClientRect();
          return event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom;
        });
        // A free drop is an explicit manual placement. A drop on a section heading
        // keeps the zone grouped and changes the pin instead.
        if (!heading && sectioned(over)) toggleChoice('manualZones', over);
        if (heading && conversations && !infraTasks.has(id) && (heading.dataset.section === 'Priority') !== conversations.pins.includes(id)) toggleChoice('pins', id);
        onPlaceCard?.(over, id, slot.col, slot.before, heading ? undefined : frame);
      },
      onCancel: release,
    });
  };

  // The menu's zone, while it is still on the board.
  const sessionsById = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);
  const registryKey = projectChats && Object.keys(projectChats).length ? JSON.stringify(projectChats) : undefined;
  const menuZone = menu ? groups.find((g) => g.zone.id === menu.id)?.zone ?? null : null;
  return (
    <>
      {sessions.length === 0 && grouping.boards.size === 0 && <p className="canvas-hint">Start a session in Claude Code or Codex to see it here.</p>}
      <div
        ref={board}
        inert={!!opened}
        style={opened ? { visibility: 'hidden' } : undefined}
        className={`board${drag ? ' is-dragging' : ''}${snap ? ' is-snapping' : ''}${search ? ' is-searching' : ''}`}
        onFocus={onFocus}
      >
        {paintedGroups.map(({ zone, cards }, index) => {
          const leaving = !!focus && zone.id !== scopeId;
          if (leaving && !paint.leaving.has(zone.id)) return null;
          const point = at.get(zone.id);
          const size = layoutSizes.get(zone.id);
          if (paint.deferred.has(zone.id) && point && size) {
            return <div key={zone.id} aria-hidden="true" data-zone-placeholder={zone.id}
              style={{ position: 'absolute', pointerEvents: 'none', left: point.x, top: point.y, width: size.w, height: size.h }} />;
          }
          const cwd = zoneFolder(zone, sessions);
          const projectFolder = zone.kind === 'folder' ? zone.path ?? cwd : null;
          const projectChatId = projectFolder ? projectChats?.[projectFolder] : undefined;
          const slots = cardSlots?.(zone.id);
          const bySession = new Map(cards.map((s) => [s.id, s]));
          return (
            <Zone
              key={zone.id}
              bare={!!focus && !leaving}
              scopeLeaving={leaving}
              scopeArrival={paint.arriving.has(zone.id)}
              onFocusZone={scope && !focus ? () => scope.choose(zone.id) : undefined}
              conversations={sectioned(zone.id) ? conversations : undefined}
              sectionLinks={sectionLinks}
              orderVersion={zoneOrderVersions[zone.id] ?? 0}
              ref={zoneEls.refFor(zone.id)}
              projectFolder={projectFolder ?? undefined}
              zone={zone}
              index={index}
              measuredSize={sizes.get(zone.id)}
              onFrameCard={onFrameCard && ((id, frame) => onFrameCard(zone.id, id, frame))}
              onResizeStart={view.hold}
              onResize={size => { onLayoutOp({ type: 'resizeZone', id: zone.id, size }).catch((error: Error) => setBoardError(error.message)); }}
              previews={boardPreviews?.(zone)}
              tile={boardTile?.(zone) ?? null}
              boardItems={zoneItems?.(zone)}
              onMoveTile={focus && !leaving ? moveTile : undefined}
              sessionCount={scope ? scope.activity.sessionsByZone.get(zone.id)?.length ?? 0 : cards.length}
              workingCount={scope?.activity.workingByZone.get(zone.id)?.length}
              linkedBoards={grouping.byZone.get(zone.id)}
              onOpenBoard={openBoard}
              sessions={grouping.cardsByZone.get(zone.id) ?? cards}
              at={(leaving ? allPositions.current : at).get(zone.id) ?? null}
              selectedId={selectedId}
              now={now}
              onSelect={onSelect}
              onLabelPointerDown={(e) => startZoneDrag(zone, e)}
              onRename={(name) => { onLayoutOp({ type: 'renameZone', id: zone.id, name }).catch(() => {}); }}
              onMenu={drag || focus ? undefined : (p) => setMenu({ id: zone.id, ...p })}
              onNewSession={onNewSession && cwd !== null ? () => onNewSession(zone) : undefined}
              onExplore={onExplore && cwd !== null ? () => onExplore(zone) : undefined}
              exploring={exploringId === zone.id}
              archivedChats={layout.archivedChats}
              projectChatId={projectChatId}
              sessionsById={sessionsById}
              orchestratorBoxes={projectFolder ? orchestratorBoxes?.[projectFolder] : undefined}
              unresolvedFolder={registryKey && !projectChatId ? projectFolder ?? undefined : undefined}
              registryKey={registryKey}
              hasProjectChat={!!projectFolder}
              onCardPointerDown={(id, e) => startCardDrag(id, bySession.get(id), zone.id, e)}
              dragCard={drag?.kind === 'card' && drag.from === zone.id ? drag.id : null}
              dropTarget={(drag?.kind === 'card' && drag.over === zone.id) || dropZone === zone.id}
              moving={drag?.kind === 'zone' && drag.id === zone.id}
              lifted={drag?.kind === 'card' && drag.from === zone.id}
              onRendered={glideCards}
              search={search ?? null}
              waits={waits}
              plans={planCards}
              infraTasks={infraTasks}
              slots={grouping.byZone.has(zone.id) ? parentSlots(slots, grouping.folded) : slots}
              onTidy={onTidyZone && cards.length > 1 ? () => tidy(zone.id) : undefined}
            />
          );
        })}
        {!focus && freeItems}
        <CanvasLinks outside={outside} onArchive={onArchive} onGroup={(run, title, member) => {
          const zone = groups.find(g => g.cards.some(s => s.id === run.node)) ?? groups.find(g => g.cards.some(s => s.id === member));
          if (zone) void changeBoard({ type: 'groupRun', id: run.id, zoneId: zone.zone.id, title: title.slice(0,120) });
        }} onNewSession={onNewLinkedSession} board={board} scale={() => view.transform.k} runs={runs} sessions={sessions} ref={links} />
      </div>
      {opened && visit && <LinkedBoardView key={opened.id} run={opened} runs={runs} sessions={sessions} now={now}
        project={grouping.parent.get(opened.id)!} returnLabel={focus?.zone.name ?? 'All zones'} zoom={visit.camera.k} selectedId={selectedId}
        archivedChats={layout.archivedChats} onArchive={onArchive} onSelect={onSelect} onBack={closeBoard}
        onRename={title => { void changeBoard({ type:'groupRun', id:opened.id, zoneId:grouping.parent.get(opened.id)!.id, title }); }}
        onUngroup={() => { void changeBoard({ type:'ungroupRun', id:opened.id }); }}/>}
      {boardError && <div className="linked-error" role="alert">{boardError} <button onClick={() => setBoardError('')}>Dismiss</button></div>}
      {menuZone && menu && (
        <ZoneMenu
          key={menuZone.id}
          zone={menuZone}
          onFocusZone={scope && !focus ? () => scope.choose(menuZone.id) : undefined}
          mode={conversations ? { sectioned: sectioned(menuZone.id), toggle: () => toggleChoice('manualZones', menuZone.id) } : undefined}
          onSave={(values) => onLayoutOp({ type: 'editZone', id: menuZone.id, ...values })}
          at={menu}
          onClose={closeMenu}
          onTidy={onTidyZone && (groups.find((g) => g.zone.id === menuZone.id)?.cards.length ?? 0) > 1 ? () => tidy(menuZone.id) : undefined}
          // A custom zone is deleted; a folder zone is hidden until one of its sessions runs again.
          onDelete={() => {
            const op: LayoutOp = menuZone.kind === 'custom'
              ? { type: 'deleteZone', id: menuZone.id }
              : { type: 'hideZone', id: menuZone.id, at: Date.now() };
            onLayoutOp(op).catch(() => {});
          }}
        />
      )}
    </>
  );
}
