import { createPortal } from 'react-dom';
import { ZoneActionsHost } from '../canvas/zoneFocus.ts';
import { HatchRule } from '../micro/HatchRule.tsx';
import { ProjectRun } from '../projectRun/ProjectRun.tsx';
import { conversationSections, familySections, priorityChat, stateTier, type ShownOrder } from '../canvas/conversationSections.ts';
import { INFRA_WIDTH } from '../board/zoneGeometry.ts';
import { useWorkflowSteps } from '../workflows/store.ts';
import type { BoardInfraTask } from '../canvas/boardInfraTasks.ts';
import { showsInfraChip } from './InfraChip.tsx';
import { useConversations, type Conversations } from '../canvas/conversations.ts';
import { needsOwner } from '../briefing.ts';
import { memberOf, type BoardRun } from '../links/boardGrouping.ts';
import { LinkedBoardCard } from '../links/LinkedBoard.tsx';
// A zone: a tinted region with a label, a project marker, a count and its cards in tidy columns.
// The label is the zone's handle: drag it to move the zone, double-click it (or Enter) to rename.
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import type { SessionView, ZoneLayout } from '../../../shared/types.ts';
import { MIN_ZONE_HEIGHT, ZONE_CONTENT_TOP, zoneColumns, zoneSize, type ZoneSize } from '../../../shared/zoneSize.ts';
import { DRAG_THRESHOLD, trackDrag } from '../canvas/drag.ts';
import { useSlotSettings } from '../canvas/slotSettings.ts';
import { readSlots } from '../canvas/stackCards.ts';
import { wrapSlots } from '../canvas/cardSlots.ts';
import { COLUMN_GAP, COLUMN_STEP, type TileBox } from '../canvas/zoneFlow.ts';
import { useTileLive } from '../preview/boardTile.ts';
import { zoneGeometry, PREVIEW_ID, type Box } from '../board/zoneGeometry.ts';
import { useItemLive } from '../board/itemLive.ts';
import { DropSlot, itemTilesFor, tilePress, ZoneItemsLayer, type MoveTile, type ZoneItem } from '../board/ZoneItems.tsx';
import { useBoardDeparture } from '../canvas/useBoardDeparture.ts';
import { useElementMap } from '../canvas/useElementMap.ts';
import { WorkingCount, sessionWords, workingWords } from './WorkingCount.tsx';
import { zoneHue, ZoneMark } from './ZoneMark.tsx';
import { newSessionBridge } from '../bridge.ts';
import { projectDraftId } from '../agent/agent.ts';
import { OrchestratorCard } from './OrchestratorCard.tsx';
import type { PlanView } from '../../../shared/plans.ts';
import { Card } from './Card.tsx';
import { titleOf } from '../briefing.ts';
import { instant } from '../useClosing.ts';
import { PANEL_EXIT_MS } from '../useLingering.ts';
import type { CardWait } from '../links/links.ts';
import type { SearchHits } from './JumpBox.tsx';
import type { CardFrame, ZoneSlots } from '../../../shared/cardSlots.ts';
import { FoldDeck } from './FoldDeck.tsx';

/** A zone's or card's class while a search is typed: ` is-hit` (` is-hit-active` too for the one
    the arrows are on), or nothing when it does not match or no search is on. */
export const searchClass = (search: SearchHits | null, id: string, hits: ReadonlySet<string> | undefined): string =>
  search === null || hits === undefined || !hits.has(id) ? '' : search.active === id ? ' is-hit is-hit-active' : ' is-hit';

/** What removing a zone does, said before it happens. `restoreFrom` names where a removed folder
    zone can be brought back. */
export const removeNote = (z: ZoneLayout, restoreFrom: string): string => z.kind === 'custom'
  ? `Delete “${z.name}”? Its cards go back to their folder zones.`
  : `Remove “${z.name}” from the canvas? Its sessions come back if one of them runs again, or from ${restoreFrom}.`;

/** Heights used until the browser has measured the real ones (first frame only). */
export function estimateCard(s: SessionView): number {
  if (s.state === 'idle' || s.state === 'unknown') return 82;
  const subRows = Math.ceil(Math.min(s.subagents.length, 4) / 2);
  return 120 + (subRows === 0 ? 0 : 24 + subRows * 60 + (subRows - 1) * 24);
}

type Heights = Record<string, number>;
const sameHeights = (a: Heights, b: Heights) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

/** The open board preview kept in this zone: its saved slot and size, and what to draw there. */
export interface BoardTile extends TileBox { node: ReactNode }

export interface ZoneProps {
  bare?: boolean;
  scopeLeaving?: boolean;
  scopeArrival?: boolean;
  onFocusZone?(): void;
  conversations?: Conversations;
  sectionLinks?: readonly { from: string; to: string }[];
  orderVersion?: number;
  projectFolder?: string;
  zone: ZoneLayout;
  onResize?(size: ZoneSize | null): void;
  measuredSize?: { w: number; h: number };
  previews?: ReactNode;
  /** The open board preview, when it belongs here; cards flow around it (zoneFlow.ts). */
  tile?: BoardTile | null;
  /** Images kept in this zone (web/src/board): cards flow around them too. */
  boardItems?: readonly ZoneItem[];
  onMoveTile?: MoveTile;
  sessions: SessionView[];
  sessionCount?: number;
  /** How many sessions work here (canvas/zoneActivity.ts): the tab on the zone's top edge. */
  workingCount?: number;
  linkedBoards?: BoardRun[];
  onOpenBoard?(id: string): void;
  /** Position on the board, or null while the zone waits for first placement. */
  at: { x: number; y: number } | null;
  selectedId: string | null;
  now: number;
  onSelect(id: string, trigger: HTMLElement, keyboard: boolean): void;
  /** A press on the label: the start of a zone drag. */
  onLabelPointerDown?(e: PointerEvent<HTMLElement>): void;
  onRename?(name: string): void;
  /** A right-click on the zone (or the menu key on its label): open its menu at this screen point. */
  onMenu?(at: { x: number; y: number }): void;
  /** The label's "+": a new session in this zone's folder (folder zones only). */
  onNewSession?(): void;
  /** The label's Files button: open (or close) the project explorer on this zone's folder. */
  onExplore?(): void;
  /** This zone's explorer is open: its Files button stays lit. */
  exploring?: boolean;
  archivedChats?: Record<string, string>;
  projectChatId?: string;
  sessionsById?: ReadonlyMap<string, SessionView>;
  /** The project's other orchestrator conversations, hung under its orchestrator card. */
  orchestratorBoxes?: import('./OrchestratorCard.tsx').OrchestratorBox[];
  unresolvedFolder?: string;
  registryKey?: string;
  hasProjectChat?: boolean;
  /** A press on one of the zone's cards. */
  onCardPointerDown?(id: string, e: PointerEvent<HTMLElement>): void;
  /** The id of the card being dragged from this zone. */
  dragCard?: string | null;
  /** A dragged card from another zone is over this one. */
  dropTarget?: boolean;
  /** The zone itself is being dragged. */
  moving?: boolean;
  /** One of the zone's cards is being dragged: the zone rides above the others so the card does. */
  lifted?: boolean;
  /** The zone's place among the zones drawn: staggers its entrance (docs/motion.md). */
  index?: number;
  /** Report a local restack so cards can glide to their new slots before paint. */
  onRendered?(): void;
  /** The search box's matches while a query is typed: this zone and its cards lit or dimmed. */
  search?: SearchHits | null;
  /** Prompts queued for cards here, waiting on other sessions (web/src/links), by card id. */
  waits?: ReadonlyMap<string, CardWait>;
  /** Each orchestrator's plan, by its chat id (web/src/plans): a checklist on its card. */
  plans?: ReadonlyMap<string, PlanView>;
  infraTasks?: ReadonlyMap<string, BoardInfraTask>;
  /** Where the cards sit (web/src/canvas/cardSlots.ts): each column's cards here now, and the
      cards in the older group. Without it the cards stack shortest column first. */
  slots?: ZoneSlots;
  onFrameCard?(id: string, frame: CardFrame): void;
  onResizeStart?(): void;
  /** The label's Tidy: the zone's cards re-ordered by recent activity (with an undo). */
  onTidy?(): void;
  ref?: Ref<HTMLElement>;
}

function RenameField({ name, onDone }: { name: string; onDone(name: string | null): void }) {
  // Enter or Esc ends the edit; the blur that may follow the field's removal must not end it again.
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); }
    // Handled here, so the page does not also close the detail panel.
    if (e.key === 'Escape') { e.preventDefault(); finish(null); }
  };
  return (
    <input
      className="zone-rename"
      type="text"
      defaultValue={name}
      maxLength={60}
      aria-label="Zone name"
      spellCheck={false}
      autoComplete="off"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={onKeyDown}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function CardResizeHandle({ id, name, box, hold, preview, save }: {
  id: string; name: string; box: Box; hold?(): void;
  preview(frame: CardFrame | null): void; save(frame: CardFrame): void;
}) {
  const resized = (dx: number, dy: number): CardFrame => ({
    outside: box.outside, left: box.left, top: box.top, resizedAt: Date.now(),
    width: Math.round(Math.max(160, Math.min(2400, box.width + dx))),
    height: Math.round(Math.max(64, Math.min(2400, box.height + dy))),
  });
  const reset = () => save({ outside: box.outside, left: box.left, top: box.top, width: 232, height: 0 });
  return <button type="button" className="card-resize" data-resize-card={id} aria-label={`Resize ${name}`}
    style={{ left: box.left + box.width - 18, top: box.top + box.height - 18 }}
    title="Drag or use arrow keys to resize. Double-click or press Enter to fit contents."
    onDoubleClick={reset}
    onPointerDown={e => {
      if (e.button !== 0) return;
      const grip = e.currentTarget;
      const scale = grip.getBoundingClientRect().width / grip.offsetWidth;
      hold?.();
      trackDrag(e.nativeEvent, grip, { frameMoves: true,
        onMove: (x, y) => preview(resized(x / scale, y / scale)),
        onDrop: (x, y) => { save(resized(x / scale, y / scale)); preview(null); },
        onCancel: () => preview(null),
      });
    }}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); reset(); return; }
      const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
      if (!delta) return;
      e.preventDefault();
      e.stopPropagation();
      hold?.();
      save(resized(delta[0]!, delta[1]!));
    }}><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true"><path d="m2 8 6-6m-2 6 2-2" /></svg></button>;
}

const NO_BOARDS: BoardRun[] = [];
const NO_ITEMS: readonly ZoneItem[] = [];

export function Zone({
  bare, scopeLeaving, scopeArrival, onFocusZone, conversations, sectionLinks, orderVersion, projectFolder, zone, measuredSize, onResize, previews, tile = null, boardItems = NO_ITEMS, onMoveTile, sessions, sessionCount = sessions.length, workingCount = 0, linkedBoards = NO_BOARDS, onOpenBoard, archivedChats, projectChatId, sessionsById, orchestratorBoxes, unresolvedFolder, registryKey, hasProjectChat, at, selectedId, now, onSelect, onLabelPointerDown, onRename, onMenu, onNewSession, onExplore, exploring = false, onCardPointerDown,
  dragCard = null, dropTarget = false, moving = false, lifted = false, index = 0, onRendered, search = null, slots, onTidy, waits, plans, infraTasks, ref, onFrameCard, onResizeStart,
}: ZoneProps) {
  // Returning to an existing zone reveals one surface. Only genuinely new cards
  // arriving later should play their staggered entrances.
  const [revealing] = useState(!!scopeArrival);
  const [draftSize, setDraftSize] = useState<ZoneSize | null>(null);
  const sizePreference = draftSize ?? zone.size;
  const limit = sizePreference && zoneColumns(sizePreference.width);
  const [resizingCard, setResizingCard] = useState<{ id: string; frame: CardFrame } | null>(null);
  const [editing, setEditing] = useState(false);
  const foldKey = 'agent-canvas.older-open.' + zone.id;
  const [foldChoice, setFoldChoice] = useState<boolean | null>(() => {
    try {
      const value = localStorage.getItem(foldKey);
      return value === null ? null : value === '1';
    } catch { return null; }
  });
  const settings = useSlotSettings();
  const foldOpen = foldChoice ?? (settings.foldAfterHours === null);
  const [dismissedSearch, setDismissedSearch] = useState<SearchHits | null>(null);
  function toggleOlder(open: boolean) {
    setFoldChoice(open);
    setDismissedSearch(open ? null : search);
    try { localStorage.setItem(foldKey, open ? '1' : '0'); } catch { /* Use the in-memory choice. */ }
  }
  const actionsHost = useContext(ZoneActionsHost);
  const [runHeader, setRunHeader] = useState<HTMLSpanElement | null>(null);
  const label = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (revealing) {
      for (const card of label.current?.parentElement?.querySelectorAll<HTMLElement>('.card') ?? []) card.dataset.moved = '';
    }
  }, [revealing]);
  useBoardDeparture(label, 'zone', zone.id);
  const [cardH, setCardH] = useState<Heights>({});

  // Card heights do not depend on which column a card lands in, so measuring after render and
  // stacking again settles in one pass.
  const measure = () => {
    // An orchestrator's other conversations hang under it (OrchestratorCard): the next card goes below them.
    const cards = Object.fromEntries([...cardEls.els].map(([id, el]) => [id, el.offsetHeight + (Number(el.dataset.hang) || 0)]));
    setCardH((prev) => (sameHeights(prev, cards) ? prev : cards));
  };
  // Fonts arriving or text changing reflows cards without a React render: the observer sees it.
  const cardEls = useElementMap(measure, true);
  // Cards coming and going: measure before the browser paints the estimates.
  const shown = sessions.map((s) => s.id).join(' ');
  useLayoutEffect(measure, [shown, orchestratorBoxes?.length]);
  useLayoutEffect(() => { onRendered?.(); }, [cardH, onRendered]);

  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  // A linked checkout can share its coordinator with a differently named zone. Resolve once
  // per folder/registry change, rather than spawning Git on every live session update.
  const [alias, setAlias] = useState<{ folder: string; key?: string; id: string } | null>(null);
  useEffect(() => {
    if (!unresolvedFolder) return;
    let live = true;
    newSessionBridge.projectChat(unresolvedFolder).then(id => {
      if (live && id) setAlias({ folder: unresolvedFolder, key: registryKey, id });
    }).catch(() => {});
    return () => { live = false; };
  }, [unresolvedFolder, registryKey]);
  const aliasId = alias && alias.folder === unresolvedFolder && alias.key === registryKey ? alias.id : undefined;
  const pinnedId = hasProjectChat ? projectChatId ?? aliasId : undefined;
  const coordinator = pinnedId ? byId.get(pinnedId) ?? sessionsById?.get(pinnedId) : undefined;
  const pinSlot = hasProjectChat && !(pinnedId && archivedChats && Object.hasOwn(archivedChats, pinnedId)) ? projectDraftId(zone.id) : null;
  // With slots, each card keeps its column and its place in it; the orchestrator heads the first.
  const slotKey = slots && JSON.stringify(slots.columns);
  const { kinds, pins } = useConversations();
  const [finishedOpen, setFinishedOpen] = useState(false);
  const [dismissedFinishedSearch, setDismissedFinishedSearch] = useState<SearchHits | null>(null);
  const workflowSteps = useWorkflowSteps();
  const chips = useMemo(() => new Set(sessions.filter(s => s.id !== pinnedId && showsInfraChip(s, kinds?.[s.id], waits?.get(s.id), workflowSteps.get(s.id)?.step)).map(s => s.id)),
    [sessions, pinnedId, kinds, waits, workflowSteps]);
  const outside = bare ? slots?.frames : undefined;
  const finished = sessions.filter(s => s.id !== pinnedId && !outside?.[s.id]?.outside && infraTasks?.get(s.id)?.folded).map(s => s.id);
  // A single finished task shows as its chip: folding one row away saves nothing.
  const finishedShown = finishedOpen || finished.length === 1 || (search !== dismissedFinishedSearch && finished.some(id => search?.cards?.has(id)));
  const items = useMemo(() => {
    const height = (s: SessionView) => cardH[s.id] ?? (chips.has(s.id) ? 44 : estimateCard(s));
    const list: { id: string; cardH: number; compact?: boolean; col?: number }[] = [];
    if (slots) {
      const grid = limit === undefined ? slots : wrapSlots(slots, limit);
      grid.columns.forEach((column, col) => {
        for (const id of column) { const s = byId.get(id); if (s && id !== pinnedId && (outside?.[id]?.outside || !infraTasks?.get(id)?.folded)) list.push({ id, cardH: height(s), compact: chips.has(s.id), col }); }
      });
      // An older slot may contain a newly failed, queued or incomplete task. Bring
      // it back onto the board without changing the owner's stored card slots.
      for (const id of slots.earlier) {
        const task = infraTasks?.get(id);
        if (task && (!task.folded || outside?.[id]?.outside)) list.push({ id, cardH: height(byId.get(id)!), compact: chips.has(id), col: 0 });
      }
    } else {
      for (const s of sessions) if (s.id !== pinnedId && !infraTasks?.get(s.id)?.folded) list.push({ id: s.id, cardH: height(s), compact: chips.has(s.id), col: limit === undefined ? undefined : list.length % limit });
    }
    for (const run of linkedBoards) {
      const id = `linked:${run.id}`;
      list.unshift({ id, cardH: cardH[id] ?? 156, col: 0 });
    }
    if (pinSlot) list.unshift({ id: pinSlot, cardH: cardH[pinSlot] ?? 112, ...(slots ? { col: 0 } : {}) });
    return list;
  }, [sessions, byId, slotKey, slots?.earlier, outside, limit, cardH, chips, infraTasks, pinnedId, pinSlot, coordinator, linkedBoards]);
  // Search temporarily reveals matching older chats without saving a different zone preference.
  const folded = slots?.earlier.filter((id) => id !== pinnedId && !infraTasks?.has(id) && byId.has(id)) ?? [];
  const foldShown = folded.length > 0 && (foldOpen || (search !== dismissedSearch && search?.cards !== undefined && folded.some((id) => search.cards!.has(id))));
  const foldCards = useRef<HTMLDivElement>(null);
  const [keepFold, setKeepFold] = useState(false);
  const drawFold = folded.length > 0 && (foldShown || keepFold);
  useLayoutEffect(() => {
    if (foldShown) { setKeepFold(true); return; }
    if (!keepFold) return;
    if (instant()) { setKeepFold(false); return; }
    const timer = window.setTimeout(() => setKeepFold(false), PANEL_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [foldShown, keepFold]);

  // Measure the fold in canvas pixels once per size change. Only the painted rim and
  // the cards' clip move between states, so board placement never chases the animation.
  useLayoutEffect(() => {
    const cards = foldCards.current;
    const zoneEl = cards?.closest<HTMLElement>('.zone');
    if (!cards || !zoneEl) return;
    const measureFold = () => zoneEl.style.setProperty('--earlier-height', `${cards.offsetHeight}px`);
    measureFold();
    const observer = new ResizeObserver(measureFold);
    observer.observe(cards);
    return () => { observer.disconnect(); zoneEl.style.removeProperty('--earlier-height'); };
  }, [drawFold]);
  // The board preview: where it rests (its saved slot), and where the cards make room for it,
  // which while it is in the hand is the slot under it, here or in another zone.
  const live = useTileLive(zone.id);
  const home = tile;
  const size = home ? live?.size : undefined;
  const resting = home && { ...home, ...live?.anchor, ...size };
  const held = live?.over !== undefined;
  const over = held && live.over?.place.zone === zone.id ? live.over : null;
  const room: TileBox | null = over
    ? { ...over.place, width: over.width, height: over.height }
    : held ? null : resting;
  const hand = useItemLive(zone.id);
  // Re-rank on a status, membership, link or pin change, or Tidy. Only a chat whose pin or
  // state changed (or a new one) moves; the rest keep their places. Live status and card
  // sizes still update, without moving a conversation while the owner reads it.
  const sortable = useMemo(() => outside ? items.filter(it => !outside[it.id]?.outside) : items, [items, outside]);
  const membership = useMemo(() => JSON.stringify(sortable.map(it => it.id).sort()), [sortable]);
  const localEdges = useMemo(() => {
    const itemIds = new Set(sortable.map(it => it.id));
    return (sectionLinks ?? []).map(e => ({
      from: e.from === pinnedId && pinSlot ? pinSlot : e.from,
      to: e.to === pinnedId && pinSlot ? pinSlot : e.to,
    })).filter(e => itemIds.has(e.from) && itemIds.has(e.to));
  }, [sectionLinks, membership, pinnedId, pinSlot]);
  const topology = JSON.stringify(localEdges);
  const sectionChats = useMemo(() => conversations && sortable.map(it => {
    const board = linkedBoards.find(r => it.id === `linked:${r.id}`);
    const priority = board && (board.status === 'blocked' || [board.node, ...board.edges.map(e => e.from)].some(id => {
      const member = id ? sessionsById?.get(id) : undefined;
      return member && needsOwner(member);
    }));
    return { id: it.id, session: it.id === pinSlot ? coordinator : byId.get(it.id), priority, compact: it.compact };
  }), [sortable, !!conversations, linkedBoards, byId, sessionsById, pinSlot, coordinator]);
  // Re-rank on what can change a chat's place (stateTier) while the board is in view. Prompts,
  // activity text, status file touches and elapsed-time ticks by themselves do not.
  const liveRanks = useMemo(() => selectedId === null && sectionChats ? JSON.stringify(sectionChats.map(chat =>
    [chat.id, chat.compact, priorityChat(chat), stateTier(chat)])) : '', [selectedId, sectionChats]);
  // The order this zone showed last. Tidy (a new orderVersion) sorts the whole zone afresh.
  const lastOrder = useRef<{ version?: number; shown?: ShownOrder }>({});
  const sections = useMemo(() => {
    if (!conversations || !sectionChats) return undefined;
    if (lastOrder.current.version !== orderVersion) lastOrder.current = { version: orderVersion };
    return conversationSections(sectionChats, localEdges, conversations, pinSlot, lastOrder.current);
  },
    [liveRanks, pinSlot, membership, topology, conversations?.pins, conversations?.messages, !!conversations, orderVersion, selectedId === null, pinnedId]);
  const itemTiles = useMemo(() => itemTilesFor(boardItems, hand, zone.id).map(tile => {
    // A note grows in the DOM as the owner types, before its debounced size reaches the layout.
    if ((tile.id.startsWith('note:') || tile.id.startsWith('run-output:') || tile.id.startsWith('preview-row:')) && hand?.id !== tile.id) tile.height = cardH[tile.id] ?? tile.height;
    const position = outside?.[tile.id];
    if (position?.outside && hand?.id !== tile.id && (tile.automatic || tile.id.startsWith('thread:'))) {
      tile.left = position.left;
      tile.top = position.top;
      tile.outside = true;
    }
    if (tile.beside && tile.beside === pinnedId && pinSlot) tile.beside = pinSlot;
    return tile;
  }), [boardItems, hand, zone.id, pinnedId, pinSlot, cardH, outside]);
  const frames = useMemo(() => {
    const saved = resizingCard ? { ...slots?.frames, [resizingCard.id]: resizingCard.frame } : slots?.frames;
    if (!saved || !chips.size) return saved;
    // Keep the manual anchor. Restore the saved full-card size when the chat needs attention.
    return Object.fromEntries(Object.entries(saved).map(([id, f]) => [id, chips.has(id) ? { ...f, width: INFRA_WIDTH, height: 0 } : f]));
  }, [slots?.frames, resizingCard, chips]);
  // In a manually ordered zone Tidy's persisted slots supply the reading order. Reuse
  // the section dependency sort to keep a family together without adding section headings.
  const packedFamilies = useMemo(() => {
    if (sections || !slots?.packed) return undefined;
    const ids = readSlots(sortable, id => id === pinSlot || id.startsWith('linked:'));
    if (!localEdges.length) return ids.map(id => [id]);
    return familySections(ids.map(id => ({ id, compact: chips.has(id) })), localEdges, pinSlot).flatMap(s => s.families);
  }, [slots?.packed, sections, sortable, localEdges, pinSlot, chips]);
  const roomKey = room && [room.outside, room.left, room.col, room.top, room.resizedAt, room.width, room.height].join('/');
  const gridMinHeight = bare ? Math.max(MIN_ZONE_HEIGHT, (sizePreference?.minHeight ?? 0) - ZONE_CONTENT_TOP - 16) : 0;
  const available = sizePreference ? sizePreference.width - 32 : Infinity;
  const movingCard = hand?.over !== undefined && hand.rest && items.some(card => card.id === hand.id) ? hand : null;
  const flow = useMemo(() => zoneGeometry(items, room, itemTiles, frames, available, sections, { focused: bare, heldId: movingCard?.id, orchestrator: pinSlot, packedFamilies }),
    [bare, items, movingCard?.id, roomKey, itemTiles, frames, available, sections, pinSlot, packedFamilies]);
  // A card's number is its place on the board, read like text: by row, then along it.
  const order = useMemo(() => new Map([...flow.boxes].filter(([id]) => byId.has(id))
    .sort(([, a], [, b]) => a.top - b.top || a.left - b.left).map(([id], i) => [id, i])), [flow.boxes, byId]);
  const restingPreview = useRef(flow.boxes.get(PREVIEW_ID));
  if (!held) restingPreview.current = flow.boxes.get(PREVIEW_ID);
  const rest = held ? restingPreview.current : flow.boxes.get(PREVIEW_ID);
  // IPC snapshots replace even unchanged session objects. Only new slots, a
  // remounted card, or a change to the fold can change the glide coordinates.
  const cardLayout = JSON.stringify([flow.columns, [...flow.boxes], [...chips], pinSlot, pinnedId, folded, finished, finishedShown, limit, bare]);
  useLayoutEffect(() => { onRendered?.(); }, [cardLayout, drawFold, foldShown, onRendered]);

  // A zone placed after it first rendered keeps `is-placing` (no transition) until two frames
  // later, so the browser has drawn its first position before the glide is switched on.
  const placed = at !== null;
  const [glides, setGlides] = useState(placed);
  useEffect(() => {
    if (!placed || glides) return;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setGlides(true)); });
    return () => cancelAnimationFrame(frame);
  }, [placed, glides]);

  const finishRename = (name: string | null) => {
    setEditing(false);
    // Keyboard focus goes back to the label rather than falling to the page.
    if (label.current?.contains(document.activeElement)) label.current.focus({ preventScroll: true });
    if (name !== null && name.trim() !== '' && name.trim() !== zone.name) onRename?.(name);
  };
  const onLabelKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!editing && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); setEditing(true); }
    if (!editing && onMenu && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      onMenu({ x: r.left, y: r.bottom + 4 });
    }
  };
  const flags = `${placed ? (glides ? '' : ' is-placing') : ' is-unplaced'}${dropTarget ? ' is-drop' : ''}${moving ? ' is-moving' : ''}${lifted || (held && home) || (hand?.home === zone.id && (hand.over !== undefined || hand.size !== undefined)) ? ' is-lifted' : ''}${searchClass(search, zone.id, search?.zones)}`;

  const renderEntry = (id: string) => {
    const box = movingCard?.id === id ? { ...movingCard.rest!, width: frames?.[id]?.width ?? 232 } : flow.boxes.get(id)!;
    const style: CSSProperties = { position: 'absolute', left: box.left, top: box.top, width: box.width,
      height: frames?.[id]?.height || undefined, overflow: frames?.[id]?.height ? 'auto' : undefined };
    const linked = linkedBoards.find(run => id === `linked:${run.id}`);
    if (linked) return <LinkedBoardCard key={id} ref={cardEls.refFor(id)} style={style} run={linked} byId={sessionsById ?? byId}
      onPointerDown={bare && onCardPointerDown ? e => onCardPointerDown(id, e) : undefined}
      hit={!!search?.cards && [...search.cards].some(card => memberOf(linked, card))}
      open={() => onOpenBoard?.(linked.id)}/>;
    if (id === pinSlot) {
      const target = pinnedId ?? id;
      return <OrchestratorCard key={id} ref={cardEls.refFor(id)} style={style} zoneName={zone.name}
        onPointerDown={bare && onCardPointerDown ? e => onCardPointerDown(id, e) : undefined}
        cardId={byId.has(target) ? target : id} destination={target} session={coordinator} registered={!!pinnedId} pinned={!!coordinator && pins.includes(coordinator.id)}
        selected={selectedId === target} hit={searchClass(search, target, search?.cards)}
        wait={waits?.get(target)} now={now} onOpen={(trigger, keyboard) => onSelect(target, trigger, keyboard)}
        plan={pinnedId ? plans?.get(pinnedId) : undefined} onOpenStep={onSelect} others={orchestratorBoxes} />;
    }
    const s = byId.get(id);
    if (!s) return null;
    return (
      <Card
        key={s.launchKey ?? id}
        session={s} style={style} infraResult={infraTasks?.get(s.id)?.result}
        conversation={conversations && { message: conversations.messages[s.id], pinned: conversations.pins.includes(s.id) }}
        selected={s.id === selectedId}
        now={now}
        onSelect={onSelect}
        onPointerDown={onCardPointerDown && !s.launchStatus ? (e) => onCardPointerDown(id, e) : undefined}
        dragging={dragCard === id}
        index={order.get(id) ?? 0}
        searchClass={searchClass(search, s.id, search?.cards)}
        wait={waits?.get(s.id) ?? null}
        ref={cardEls.refFor(id)}
      />
    );
  };
  const showActions = bare || !editing;
  const actions = <>
    <span className="n" key={sessionCount}>{sessionCount}<span className="zone-count-unit"> {sessionCount === 1 ? 'session' : 'sessions'}</span></span>
    <span className="zone-tools">
      {projectFolder && showActions && <span ref={setRunHeader} className="run-buttons" />}
      {onTidy && showActions && (
        <button
          type="button"
          className="zone-tidy"
          aria-label={`Tidy ${zone.name}`}
          title={conversations ? "Refresh conversation order" : "Tidy cards · group linked chats and sort by recent activity"}
          // As the "+": no zone drag, no rename.
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={onTidy}
        >
          <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h7M3 11.5h4" /></svg>
        </button>
      )}
      {onExplore && showActions && (
        <button
          type="button"
          className="zone-files"
          aria-pressed={exploring}
          aria-label={`Files in ${zone.name}`}
          title={exploring ? `Close files in ${zone.name}` : `Files in ${zone.name}`}
          // As the "+": no zone drag, no rename.
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={onExplore}
        >
          <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z" /><path d="M2 7h12" /></svg>
        </button>
      )}
      {onNewSession && showActions && (
        <button
          type="button"
          className="zone-new"
          aria-label={`New session in ${zone.name}`}
          title={`New session in ${zone.name}`}
          // The label drags the zone and renames it on double-click; the button does neither.
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={onNewSession}
        >
          <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.5v7M2.5 6h7" /></svg>
        </button>
      )}
    </span>
  </>;
  return (
    <section
      ref={ref}
      inert={scopeLeaving || undefined}
      data-scope-leaving={scopeLeaving || undefined}
      data-scope-arrival={revealing || undefined}
      className={`zone${bare ? ' is-bare' : ''}${flags}${foldShown ? ' is-earlier-open' : ''}`}
      // Positioned by the translate property, so a zone pushed down by a neighbour glides there,
      // and scale (entrance, lift) stays about the zone's own middle.
      style={{ minWidth: sizePreference && sizePreference.width - (bare ? 32 : 0), minHeight: bare ? undefined : sizePreference?.minHeight, '--column-gap': `${COLUMN_GAP}px`, '--zone-w': measuredSize && `${measuredSize.w}px`, '--zone-h': measuredSize && `${measuredSize.h}px`,
        '--zone-depth': Math.round(at?.y ?? 0) - 1_000_000,
        '--zone-hue': zoneHue(zone), '--i': index, left: bare ? 16 : undefined, top: bare ? ZONE_CONTENT_TOP : undefined,
        translate: `${(at?.x ?? 0) - (bare ? 16 : 0)}px ${(at?.y ?? 0) - (bare ? ZONE_CONTENT_TOP : 0)}px` } as CSSProperties}
      aria-label={zone.name}
      data-zone-id={zone.id}
      onPointerDownCapture={onMoveTile && (e => tilePress(boardItems, onMoveTile, e))}
      data-live-resize={resizingCard || draftSize || hand?.size || live?.size ? '' : undefined}
      onContextMenu={onMenu && !editing ? (e) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }); } : undefined}
    >
      <header
        ref={label}
        className="zone-label" inert={bare} aria-hidden={bare || undefined}
        data-section={sections?.[0]?.name === 'Priority' ? 'Priority' : undefined}
        tabIndex={editing ? -1 : 0}
        title={onFocusZone ? "Drag to move, double-click to focus, F2 to rename" : "Drag to move, double-click to rename"}
        aria-label={`${zone.name}${workingWords(workingCount)}, ${sessionWords(sessionCount)}. Press Enter to rename.`}
        onPointerDown={editing ? undefined : onLabelPointerDown}
        onDoubleClick={onFocusZone ?? (() => setEditing(true))}
        onKeyDown={onLabelKeyDown}
      >
        {onMenu && !editing ? (
          <button type="button" className="zone-edit" aria-haspopup="dialog" aria-label={`Edit ${zone.name} zone`} title="Edit zone"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onMenu({ x: rect.left, y: rect.bottom + 4 });
            }}>
            <ZoneMark icon={zone.icon} />
          </button>
        ) : <ZoneMark icon={zone.icon} />}
        {editing
          ? <RenameField name={zone.name} onDone={finishRename} />
          : <span className="name" title={zone.name}>{zone.name}</span>}
        {!bare && actions}
        <HatchRule className="zone-rule" />
      </header>
      {!bare && workingCount > 0 && <WorkingCount n={workingCount} className="zone-working" />}
      {bare && actionsHost && createPortal(actions, actionsHost)}
      {projectFolder && <ProjectRun focusedZone={bare ? zone.id : undefined} key={projectFolder} root={projectFolder} name={zone.name} header={runHeader} />}
      {previews}
      <div className={sections ? "cards zone-sections" : "cards"}
        data-grid-drag={bare && (held || hand?.over !== undefined) || undefined}
        data-fit-left={flow.extent?.left} data-fit-top={flow.extent?.top}
        data-fit-right={flow.extent?.right} data-fit-bottom={flow.extent?.bottom}
        style={{ minWidth: `max(var(--held-width, 0px), ${flow.width}px)`, minHeight: `max(var(--held-height, 0px), ${Math.max(gridMinHeight, flow.height)}px)` }}>
        <ZoneItemsLayer items={boardItems} placed={flow.boxes} hand={hand} zone={zone.id} refFor={cardEls.refFor} />
        {home && rest && (
          <div className="board-tile" data-outside={home.outside || undefined} data-left={rest.left} data-top={rest.top} style={{ translate: `${rest.left}px ${rest.top}px` }}>{home.node}</div>
        )}
        {over && flow.boxes.has(PREVIEW_ID) && <DropSlot box={flow.boxes.get(PREVIEW_ID)!} />}
        {flow.headers.map(({ name, box, divider }) => <div key={name} className="zone-band-title" data-section={name}
          style={{ position: 'absolute', left: box.left, top: box.top, right: divider ? 0 : undefined, height: box.height }}>
          <h3>{name}</h3>{divider && <HatchRule />}
        </div>)}
        {flow.columns.map((column, col) => <div className="col" key={col}>{column.map(renderEntry)}</div>)}
        {onFrameCard && !hand?.over && items.map(({ id }) => {
          const box = flow.boxes.get(id);
          if (!box || chips.has(id) || byId.get(id)?.launchStatus || id.startsWith('linked:')) return null;
          const name = id === pinSlot ? 'Project orchestrator' : byId.has(id) ? titleOf(byId.get(id)!) : 'chat';
          return <CardResizeHandle key={id} id={id} name={name} box={box} hold={onResizeStart}
            preview={frame => setResizingCard(frame && { id, frame })}
            save={frame => {
              const saved = slots?.frames?.[id];
              onFrameCard(id, saved?.outside ? { ...frame, outside: true, left: saved.left, top: saved.top } : frame);
            }} />;
        })}
      </div>
      {folded.length > 0 && (
        <div className={`zone-earlier${foldShown ? ' is-open' : ''}`}>
          {flow.height > 0 && <HatchRule className="section-rule" />}
          <FoldDeck noun="older" spanWord="idle" sessions={folded.map(id => byId.get(id)!)} open={foldShown} now={now}
            data={{ 'data-folded-ids': foldShown ? undefined : JSON.stringify(folded) }}
            title={foldShown ? 'Fold idle sessions away' : 'Show idle sessions untouched for a while'}
            onToggle={() => toggleOlder(!foldShown)} />
          {drawFold && (
            <div className="cards zone-earlier-cards" ref={foldCards} inert={!foldShown}>
              {Array.from({ length: Math.max(1, Math.min(folded.length, limit ?? items.reduce((n, it) => Math.max(n, (it.col ?? 0) + 1), 0))) }).map((_, col, all) => (
                <div className="col" key={col}>
                  {folded.filter((_, i) => i % all.length === col).map((id) => (
                    <Card
                      key={id}
                      session={byId.get(id)!}
                      conversation={conversations && { message: conversations.messages[id], pinned: conversations.pins.includes(id) }}
                      selected={id === selectedId}
                      now={now}
                      onSelect={onSelect}
                      onPointerDown={onCardPointerDown ? (e) => onCardPointerDown(id, e) : undefined}
                      dragging={dragCard === id}
                      index={0}
                      searchClass={searchClass(search, id, search?.cards)}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {finished.length > 0 && <div className={`zone-earlier${finishedShown ? ' is-open' : ''}`}>
        {finished.length > 1 && <FoldDeck noun="finished tasks" spanWord="finished" sessions={finished.map(id => byId.get(id)!)} open={finishedShown} now={now}
          data={{ 'data-finished-ids': finishedShown ? undefined : JSON.stringify(finished) }}
          onToggle={() => {
            setFinishedOpen(!finishedShown);
            setDismissedFinishedSearch(finishedShown ? search : null);
          }} />}
        {finishedShown && <div className="zone-finished-tasks">{finished.map(id =>
          <Card key={id} session={byId.get(id)!} infraResult={infraTasks?.get(id)?.result}
            onPointerDown={bare && onCardPointerDown ? e => onCardPointerDown(id, e) : undefined}
            now={now} selected={id === selectedId} onSelect={onSelect} searchClass={searchClass(search, id, search?.cards)} />
        )}</div>}
      </div>}
      {onResize && (
        <button type="button" className="zone-resize" aria-label={bare ? `Resize ${zone.name} zone width` : `Resize ${zone.name} zone`}
          title={bare ? 'Drag sideways or use Left and Right to change the zone width. Double-click or press Enter to fit contents.'
            : 'Drag or use arrow keys to resize. Double-click or press Enter to fit contents.'}
          onPointerDown={e => {
            if (e.button !== 0) return;
            const el = e.currentTarget.closest<HTMLElement>('.zone')!;
            const width = el.offsetWidth;
            const height = el.offsetHeight;
            const scale = el.getBoundingClientRect().width / width;
            const resized = (dx: number, dy: number) => zoneSize(width + (bare ? 32 : 0) + dx / scale,
              bare || Math.abs(dy) < DRAG_THRESHOLD ? zone.size?.minHeight ?? MIN_ZONE_HEIGHT : height + dy / scale);
            trackDrag(e.nativeEvent, e.currentTarget, {
              frameMoves: true,
              onMove: (dx, dy) => { onResizeStart?.(); setDraftSize(resized(dx, dy)); },
              onDrop: (dx, dy) => { onResize(resized(dx, dy)); setDraftSize(null); },
              onCancel: () => setDraftSize(null),
            });
          }}
          onKeyDown={e => {
            const el = e.currentTarget.closest<HTMLElement>('.zone')!;
            const height = zone.size?.minHeight ?? MIN_ZONE_HEIGHT;
            const width = el.offsetWidth + (bare ? 32 : 0);
            let size: ZoneSize;
            switch (e.key) {
              case 'ArrowLeft': size = zoneSize(width - COLUMN_STEP, height); break;
              case 'ArrowRight': size = zoneSize(width + COLUMN_STEP, height); break;
              case 'ArrowUp': if (bare) return; size = zoneSize(el.offsetWidth, el.offsetHeight - 32); break;
              case 'ArrowDown': if (bare) return; size = zoneSize(el.offsetWidth, el.offsetHeight + 32); break;
              default: return;
            }
            e.preventDefault();
            e.stopPropagation();
            onResize(size);
          }}
          onDoubleClick={() => onResize(null)}
          onClick={e => { if (e.detail === 0) onResize(null); }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true"><path d={bare ? 'M1 6h10M4 3 1 6l3 3m4-6 3 3-3 3' : 'm3 9 6-6m-2 6 2-2'} /></svg>
        </button>
      )}
    </section>
  );
}
