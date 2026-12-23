import { ZoneFocus, useZoneFocus } from './canvas/zoneFocus.ts';
import { zoneActivity } from './canvas/zoneActivity.ts';
import { SessionLinksContext, useSessionLinks } from './chat/sessionLinks.tsx';
import { AGENT_CONNECTIONS, backendKey, connections, configured, parseBackendKey, providerOf, usesAgentKey, type BackendChoice, type BackendKey } from '../../shared/agentConnection.ts';
import { modelLabel } from '../../shared/modelLabel.ts';
import type { OrchestratorBox } from './components/OrchestratorCard.tsx';
import { useSettings, saveSettings, readSettings } from './settings.ts';
import type { BackendMenu } from './agent/BackendPicker.tsx';
import { BackendMoons } from './agent/BackendMoons.tsx';
// The page: Sessions sidebar and canvas; opening a card opens its chat in a panel docked right
// of the canvas, which narrows and stays in use. The panel's Full screen gives the chat the whole
// window; the canvas stays mounted (hidden) under it, so going back finds the same pan and zoom.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { AgentRequest } from '../../shared/agentRequests.ts';
import type { AgentThread, Layout, LayoutOp, SessionView, ZoneLayout } from '../../shared/types.ts';
import { isPlanId, runOfPlan } from '../../shared/runs.ts';
import { adoptStartedPlans, chatPins, recordOpened, useConversations } from './canvas/conversations.ts';
import { cardWaits, linesOf, plannedCards, queuedFor } from './links/links.ts';
import { approvalTask, chatPlan, reviewedSessions, reviewSteps } from './plans/boardPlans.ts';
import { PlannedChat } from './links/PlannedChat.tsx';
import type { SearchHits } from './components/JumpBox.tsx';
import type { ImageRef } from '../../shared/chat.ts';
import { AGENT_ID, AGENT_PANEL, afterClose, afterStart, agentChatId, isAgentShortcut, newConversation, orbState, projectDraftId } from './agent/agent.ts';
import { Rail } from './chat/Rail.tsx';
import { ActivityLogMenu } from './components/ActivityLogMenu.tsx';
import { RequestGlobes } from './agent/RequestGlobes.tsx';
import { AgentStart } from './agent/AgentStart.tsx';
import { useAgentInfo } from './agent/useAgentInfo.ts';
import { agentBridge, chatBridge, newSessionBridge, layoutOp, markSeen, updateApp, useAppUpdate, useSnapshot } from './bridge.ts';
import { isDone, titleOf } from './briefing.ts';
import { layoutWithPending, reconcilePending, type PendingOp } from './canvas/drag.ts';
import { GRID } from './canvas/snap.ts';
import { undoOps, type PackingMode, type ZoneMove } from './canvas/tidyZones.ts';
import { RunBoard, useRunBoard } from './projectRun/runBoard.tsx';
import { usePanZoom } from './canvas/usePanZoom.ts';
import { usePreviewZoom } from './canvas/previewZoom.ts';
import { Canvas, zonesWithCards, type ViewRequest } from './components/Canvas.tsx';
import { AguiProvider } from './agui/useAgui.tsx';
import { UiController, type UiControls } from './agui/UiController.tsx';
import { boardMaps } from './workflows/boardMaps.ts';
import { useWorkflowRuns } from './workflows/store.ts';
import { currentSteps } from './workflows/projectOperations.ts';
import { mapTileSize } from './workflows/mapLayout.ts';
import { WidgetContentView } from './widgets/Widget.tsx';
import { WidgetDataProvider, type WidgetData } from './agui/Widget.tsx';
import { GhostStage, SpeechPredictor } from './agui/Predictive.tsx';
import { useCardSlots } from './canvas/useCardSlots.ts';
import { BoardShell } from './components/BoardShell.tsx';
import { useBoardUndo } from './board/useBoardUndo.ts';
import { UndoToast } from './components/UndoToast.tsx';
import { primeChat } from './chat/useChat.ts';
import { ChatScreen, type ChatMode } from './chat/ChatScreen.tsx';
import { loadPanelWidth, panelWidthCss, savePanelWidth } from './chat/panelWidth.ts';
import { zoneFolder } from './newSession/form.ts';
import { useMindBoardTiles } from './mindBoards/tiles.tsx';
import { StartingChat, useLaunches, type StartDraft } from './newSession/launches.tsx';
import { NewSessionDialog } from './newSession/NewSessionDialog.tsx';
import { Explorer } from './explorer/Explorer.tsx';
import type { ZoneItem } from './board/ZoneItems.tsx';
import { useBoardItems } from './board/useBoardItems.tsx';
import { readNoteAppearance, saveNoteAppearance } from './notes/appearance.ts';
import { readGlassZones, saveGlassZones } from './canvas/zoneGlass.ts';
import { NoteHandoffContext, type NoteHandoff } from './notes/NoteHandoff.tsx';
import { composerDraft } from './chat/composerDraft.ts';
import { useBoardNotes } from './notes/useBoardNotes.tsx';
import { BoardMenu, useNewZoneAt } from './notes/BoardMenu.tsx';
import { PreviewWorkspace, type ToolSelection } from './preview/PreviewWorkspace.tsx';
import { BoardPreviewRow } from './preview/BoardPreviewRow.tsx';
import { readBoardPreviews, writeBoardPreviews, type BoardPreview } from './preview/boardPreviews.ts';
import { pageOf, sessionPages } from './preview/sessionPages.ts';
import { PermissionsSheet } from './onboarding/PermissionsSheet.tsx';
import { ProfilePage } from './profile/ProfilePage.tsx';
import { useAccounts } from './profile/useAccounts.ts';
import { sortCards } from './order.ts';
import { CHAT_EXIT_MS, CHAT_FADE_MS, Lingering, PANEL_ENTER_MS, useArriving, useLingering } from './useLingering.ts';
import { useOpenThreads } from './threads/useOpenThreads.tsx';
import { activeLimit } from '../../shared/interruption.ts';
import { CallAgentButton, CallKeeper } from './voice/AppCall.tsx';
import { StageOverlay } from './voice/StageOverlay.tsx';
import { CallProvider, type CallInputs } from './voice/useCall.tsx';
import type { Target } from './voice/director.ts';
import { needsCount } from '../../shared/attention.ts';

const TICK_MS = 15_000;
const NO_THREADS: readonly AgentThread[] = [];

/** The clock the time labels read: every 15 s, and whenever a new snapshot arrives. */
function useNow(snapshotAt: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);
  const receivedAt = useMemo(() => Date.now(), [snapshotAt]);
  return Math.max(now, receivedAt);
}

/** The open chat lives in the URL hash, so a reload keeps it. A malformed hash opens nothing. */
export function idFromHash(hash: string): string | null {
  let id: string;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
  return id === '' ? null : id;
}

/** The mouse's side buttons: 3 is Back, 4 is Forward. Any other button is not a history step. */
export function historyStep(button: number): -1 | 1 | null {
  if (button === 3) return -1;
  if (button === 4) return 1;
  return null;
}

const hashFor = (id: string | null): string => (id === null ? '' : `#${encodeURIComponent(id)}`);
const urlWithHash = (hash: string): string => `${window.location.pathname}${window.location.search}${hash}`;
/** How many of this window's own history steps lie behind an entry (0 for the one it opened on). */
export function historyDepth(state: unknown): number {
  const d = (state as { depth?: unknown } | null)?.depth;
  return typeof d === 'number' && Number.isInteger(d) && d > 0 ? d : 0;
}

/** The window title: the waiting count, or no count at all while the reader is unreachable. */
export function pageTitle(waiting: number, connected: boolean): string {
  if (!connected) return 'Agent canvas (reconnecting)';
  return waiting > 0 ? `(${waiting}) Agent canvas` : 'Agent canvas';
}

/** Layout ops shown at once, on top of the last snapshot, until the reader's next snapshot shows them. */
function useLayoutOps(snapshotLayout: Layout | null) {
  const [pending, setPending] = useState<PendingOp[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    if (snapshotLayout) setPending((p) => reconcilePending(p, snapshotLayout));
  }, [snapshotLayout]);

  const send = useCallback((op: LayoutOp): Promise<void> => {
    // Local previews have no durable slot, including during a concurrent drag or Tidy.
    if (op.type === 'setSlots' && op.slots) {
      const keep = (id: string) => !id.startsWith('launch:');
      const { columns, earlier, frames } = op.slots;
      op = { ...op, slots: { ...op.slots, columns: columns.map(c => c.filter(keep)), earlier: earlier.filter(keep),
        ...(frames && { frames: Object.fromEntries(Object.entries(frames).filter(([id]) => keep(id))) }) } };
    }
    const n = ++seq.current;
    // A new zone's id is the reader's to choose, so it appears with the next snapshot.
    if (op.type !== 'createZone') setPending((p) => [...p, { seq: n, op, settled: false }]);
    return layoutOp(op).then(
      () => setPending((p) => p.map((x) => (x.seq === n ? { ...x, settled: true } : x))),
      (err: unknown) => {
        setPending((p) => p.filter((x) => x.seq !== n));
        throw err;
      },
    );
  }, []);

  const layout = snapshotLayout ? layoutWithPending(snapshotLayout, pending) : null;
  return { layout, send };
}

/** The cards "Mark all seen" clears: those waiting only because they finished. */
export function replyIds(sessions: SessionView[]): string[] {
  return sessions.filter(isDone).map((s) => s.id);
}

const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
/** A key pressed with focus in the chat (or the project explorer): the canvas's keys are not for it. */
const inChat = (t: EventTarget | null): boolean => t instanceof Element && t.closest('.chat-screen, .explorer') !== null;

function restoreBoardPage(pin: BoardPreview) {
  const page = pageOf(sessionPages, pin.session);
  if (!page.url && pin.address) { page.url = pin.address; page.typed = true; }
}

export function App() {
  const { snapshot, connected } = useSnapshot();
  const now = useNow(snapshot?.generatedAt);
  const [selectedId, setSelectedId] = useState<string | null>(() => idFromHash(window.location.hash));
  const { layout, send } = useLayoutOps(snapshot?.layout ?? null);
  const [opener, setOpener] = useState<{ id: string; trigger: HTMLElement; keyboard: boolean; requestHistory?: boolean; restore?: () => void } | null>(null);
  const workspace = useRef<HTMLElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [previewSlot, setPreviewSlot] = useState<HTMLDivElement | null>(null);
  const [pinnedPreview, setPinnedPreview] = useState<string | null>(null);
  const [boardPins, setBoardPins] = useState(readBoardPreviews);
  const [boardSession, setBoardSession] = useState<string | null>(() => {
    const pin = boardPins.find(p => p.open === true);
    if (!pin) return null;
    restoreBoardPage(pin);
    return pin.session;
  });
  const [boardSlot, setBoardSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => { writeBoardPreviews(boardPins, boardSession); }, [boardPins, boardSession]);
  const savedZones = useMemo(() => new Set(boardPins.map(p => p.zone)), [boardPins]);
  // The sessions whose preview the owner opened (the header's toggle, ⇧⌘P), for this run of the app.
  // Every other session's preview starts collapsed.
  const [previewOpen, setPreviewOpen] = useState<ReadonlySet<string>>(() => new Set());
  const choosePreview = useCallback((session: string, open: boolean) => setPreviewOpen(prev => {
    if (prev.has(session) === open) return prev;
    const next = new Set(prev);
    if (open) next.add(session); else next.delete(session);
    return next;
  }), []);
  const [previewSelection, setPreviewSelection] = useState<ToolSelection>(null);
  const view = usePanZoom(workspace);
  const runBoard = useRunBoard(view);
  usePreviewZoom(workspace, view);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    let paintedStep = 0;
    return view.watch(({ x, y, k }) => {
      const step = GRID * k * (k < 0.5 ? 2 : 1);
      // Pinching between raster sizes scales the existing texture. A smaller base tile
      // keeps the layer covering the viewport, with at most 9% magnification of a dot.
      if (step < paintedStep || step >= paintedStep * 2 ** (1 / 8)) {
        paintedStep = GRID * 2 ** (Math.floor(Math.log2(step / GRID) * 8) / 8);
        el.style.backgroundSize = `${paintedStep}px ${paintedStep}px`;
      }
      const scale = step / paintedStep;
      const offset = (v: number) => ((v + 9 * k + 1 - scale) % step + step) % step - step;
      el.style.transform = `translate(${offset(x)}px, ${offset(y)}px) scale(${scale})`;
    });
  }, [view.watch]);
  const [request, setRequest] = useState<ViewRequest | null>(null);
  // Zone ids present when the owner asked for a new zone; the first custom zone not among them is it.
  const [zonesBeforeCreate, setZonesBeforeCreate] = useState<Set<string> | null>(null);
  // The New session dialog (with the folder it opened on) and the profile page, each mounted only while open.
  const [newSession, setNewSession] = useState<{ cwd: string | null; retry?: StartDraft; project?: ZoneLayout | null; after?: { id: string; name: string } } | null>(null);
  const [noteAppearance, setNoteAppearance] = useState(readNoteAppearance);
  const [glassZones, setGlassZones] = useState(readGlassZones);
  // Side panels the page portals out of .app (the activity log) take the glass setting from the root too (sidePanel.css).
  useEffect(() => { document.documentElement.toggleAttribute('data-glass-zones', glassZones); }, [glassZones]);
  const [profileOpen, setProfileOpen] = useState(false);
  // The zone whose project explorer is docked left of the canvas, if any.
  const [explorerId, setExplorerId] = useState<string | null>(null);
  /** Closes the explorer; focus inside it goes back to its zone's Files button. */
  const closeExplorer = useCallback(() => {
    const inside = document.activeElement instanceof Element && document.activeElement.closest('.explorer, .ex-viewer') !== null;
    if (inside && explorerId !== null) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-zone-id="${CSS.escape(explorerId)}"] .zone-files`)?.focus({ preventScroll: true }));
    }
    setExplorerId(null);
  }, [explorerId]);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const accounts = useAccounts(profileOpen || permissionsOpen || newSession !== null);
  const appUpdate = useAppUpdate();
  // Settings' Update opens the rail's update panel once the dialog has closed (a modal leaves it inert).
  const updateAfterSettings = useRef(false);
  const showUpdateAfterSettings = () => {
    if (!updateAfterSettings.current) return;
    updateAfterSettings.current = false;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-testid="update-app"]')?.focus();
      document.getElementById('update-panel')?.showPopover();
    });
  };
  // A session just started here: its chat opens before its card reaches the snapshot.
  const [startedId, setStartedId] = useState<string | null>(null);
  // Every open starts as the panel; Full screen lasts while the chat moves between sessions.
  const [mode, setMode] = useState<ChatMode>('panel');
  const [panelWidth, setPanelWidth] = useState<number | null>(loadPanelWidth);
  const undo = useBoardUndo();
  // A zone dragged after a tidy keeps its new position.
  const latestLayout = useRef(layout);
  latestLayout.current = layout;
  const onTidied = useCallback((moves: ZoneMove[], mode: PackingMode) => {
    undo.offer({ message: mode === 'arrange' ? 'Zones arranged' : 'Canvas tidied', restore: () => {
      if (!latestLayout.current) return;
      for (const op of undoOps(moves, latestLayout.current)) send(op).catch(() => {});
      setRequest({ kind: 'fit' });
    } });
  }, [send, undo.offer]);

  // What the search box finds while a query is typed: lit on the canvas, the rest dimmed.
  const [searchHits, setSearchHits] = useState<SearchHits | null>(null);
  const launches = useLaunches(snapshot, (key, id) => {
    if (!isPlanId(id) && idFromHash(window.location.hash) === key) primeChat(id);
  });
  const reviews = useMemo(() => reviewSteps(snapshot), [snapshot]);
  const rawSessions = useMemo(() => {
    const cards = snapshot && reviews.size ? reviewedSessions(snapshot.sessions, reviews) : snapshot?.sessions;
    if (!snapshot?.launching || !launches.list.length) return cards;
    const pending = new Set(launches.list.filter(l => !l.id && !l.error).map(l => snapshot.launching![l.key]));
    return cards?.filter(card => !pending.has(card.id));
  }, [snapshot, reviews, launches.list]);
  const archivedChats = layout?.archivedChats;
  const sessions = useMemo(() => rawSessions ? sortCards(archivedChats
    ? rawSessions.filter(s => !Object.hasOwn(archivedChats, s.id)) : rawSessions) : null, [rawSessions, archivedChats]);
  const [archiveError, setArchiveError] = useState('');
  const planned = useMemo(() => plannedCards(snapshot?.runs), [snapshot?.runs]);
  const projectConversations = snapshot?.projectConversations;
  // Where each project's orchestrator works: the project's own folder, for New session.
  const newSessionProjectFolders = useMemo(() => Object.keys(snapshot?.projectChats ?? {}), [snapshot?.projectChats]);
  const opening = launches.list.find(l => l.key === selectedId || l.id === selectedId);
  const starting = opening && (!opening.id || opening.key === selectedId || isPlanId(opening.id)) ? opening : null;
  const boardSessions = useMemo(() => {
    const secondary = new Set(projectConversations?.filter(c => c.profile).map(c => c.id));
    const cards = secondary.size ? sessions?.filter(s => !secondary.has(s.id)) : sessions;
    return cards && launches.board(planned.length ? [...cards, ...planned] : cards);
  }, [sessions, planned, projectConversations, launches.list, launches.keys, snapshot?.launching]);
  const planId = selectedId && isPlanId(selectedId) ? selectedId : null;
  const openPlan = planId ? snapshot?.runs?.find(r => r.id === runOfPlan(planId)) : undefined;
  const planOpen = !!planId && (!!openPlan || startedId === planId);
  // Only what really needs the owner counts (shared/attention.ts): finished work alone is done.
  const waiting = sessions ? needsCount(sessions) : 0;
  const selected = rawSessions?.find((s) => s.id === selectedId) ?? (opening?.id === selectedId && !starting ? opening?.card : null) ?? null;
  const projectIds = useMemo(() => new Set([...Object.values(snapshot?.projectChats ?? {}), ...(projectConversations ?? []).map(c => c.id)]), [snapshot?.projectChats, projectConversations]);
  const isProjectChat = selectedId !== null && projectIds.has(selectedId);
  const inLog = snapshot?.activityLog?.some(entry => entry.sessionId === selectedId);
  const chatId = selected?.id ?? (selectedId !== null && ((!planId && selectedId === startedId) || isProjectChat || inLog) ? selectedId : null);
  // The canvas agent's panel: open through its own place in the hash, showing the agent's
  // conversation or (before the first message, or after "New conversation") its empty state.
  const preferences = useSettings();
  // A project's other orchestrator conversations, by folder: the board hangs them under its
  // orchestrator card, each with the login it runs on, so a second one on another subscription shows.
  const orchestratorBoxes = useMemo(() => {
    const byId = new Map(rawSessions?.map(s => [s.id, s]));
    const names = new Map(preferences?.acpAgents.map(a => [a.id, a.name]));
    const out: Record<string, OrchestratorBox[]> = {};
    for (const c of projectConversations ?? []) {
      if (!c.profile) continue;
      const provider = providerOf(c.connection);
      const [model, effort] = c.profile.split('|');
      const account = c.agent ? `${provider === 'claude' ? 'Claude' : 'Codex'} · ${names.get(c.agent) ?? 'profile'}` : AGENT_CONNECTIONS[c.connection];
      (out[c.folder] ??= []).push({ id: c.id, account, model: modelLabel(provider, model, effort), session: byId.get(c.id) });
    }
    return out;
  }, [projectConversations, rawSessions, preferences?.acpAgents]);
  const globeChats = snapshot?.globeChats;
  const choices = connections.filter(c => preferences && !preferences.hiddenBackends?.includes(c)
    && configured(c, preferences.agentKeys ?? {}, accounts.accounts));
  const selectionVersion = useRef(0);
  const [pendingBackend, setPendingBackend] = useState<BackendKey>();
  // The canvas agent's backend: a connection, or a named subscription profile on its login, which
  // main checks itself (agentInfo, startAgent) since the page reads no profile's login.
  const preferred = pendingBackend ?? (preferences ? backendKey({ connection: preferences.agentConnection, agent: preferences.agentProfile }) : undefined);
  const preferredBackend = parseBackendKey(preferred);
  const onProfile = !!preferredBackend?.agent && !!preferences?.acpAgents.some(a => a.id === preferredBackend.agent);
  const checkingLogin = preferredBackend && !onProfile && !usesAgentKey(preferredBackend.connection) && !preferences?.hiddenBackends?.includes(preferredBackend.connection)
    && !accounts.accounts && accounts.readAt === null && !accounts.error;
  const backend: BackendKey | undefined = checkingLogin ? undefined : onProfile ? preferred
    : preferred && (choices as string[]).includes(preferred) ? preferred : choices[0];
  const backendLabel = (key: BackendKey) => {
    const b = parseBackendKey(key);
    if (!b) return key;
    return b.agent ? preferences?.acpAgents.find(a => a.id === b.agent)?.name ?? 'Subscription profile' : AGENT_CONNECTIONS[b.connection];
  };
  const canonical = backend ? globeChats?.[backend] : undefined;
  const agent = !globeChats || snapshot?.agent?.id === canonical?.id ? snapshot?.agent ?? null : null;
  const [settingsSection, setSettingsSection] = useState<'agents' | 'account'>();
  const [selectionError, setSelectionError] = useState('');
  const openBackendSettings = () => { setSettingsSection('agents'); setProfileOpen(true); };
  const agentOpen = snapshot !== null && selectedId === AGENT_ID;
  const [pickedRequest, setPickedRequest] = useState<AgentRequest>();
  const [agentPanel, setAgentPanel] = useState(AGENT_PANEL);
  const [archiveId, setArchiveId] = useState<string>();
  const [justStarted, setJustStarted] = useState<Partial<Record<BackendKey, string>>>({});
  const canonicalId = canonical?.id ?? (backend && justStarted[backend]) ?? null;
  const selectedThread = globeChats ? archiveId ?? canonicalId : agentChatId(agentPanel, agent);
  const agentId = agentOpen ? selectedThread : null;
  useEffect(() => { if (!agentOpen) { setAgentPanel(afterClose); setArchiveId(undefined); } }, [agentOpen]);
  const startAgent = useCallback(async (text: string, images: ImageRef[], profile?: string, noteId?: string) => {
    if (globeChats && !backend) throw new Error('Choose a configured backend in Settings.');
    const options: [backend?: BackendKey, source?: string] = [];
    if (globeChats && backend) options[0] = backend;
    if (noteId) options[1] = noteId;
    const id = await agentBridge.start(text, images, profile, ...options);
    if (globeChats && backend) setJustStarted(ids => ({ ...ids, [backend]: id }));
    else setAgentPanel(afterStart(id));
    return id;
  }, [backend, globeChats]);
  // Images on the board (web/src/board): free, or kept in a zone, which then stays drawn.
  const board = useBoardItems({ offerUndo: undo.offer, layout, send, workspace, view, search: searchHits });
  // The owner's notes (web/src/notes), placed as images are; a zone holding one stays drawn too.
  const openUsage = useCallback(() => { setSettingsSection('account'); setProfileOpen(true); }, []);
  const notes = useBoardNotes({ offerUndo: undo.offer, onOpenUsage: openUsage, layout, send, workspace, view, search: searchHits, onHandoff: (id, destination) => stageNote(id, destination) });
  const newZoneAt = useNewZoneAt({ layout, send, workspace, view });
  const threads = snapshot?.openThreads;
  const workflowRuns = useWorkflowRuns();
  const savedConversations = useConversations();
  const diagrams = useMemo(() => boardMaps(snapshot, layout, workflowRuns, savedConversations.kinds, 'automatic'), [snapshot, layout, workflowRuns, savedConversations.kinds]);
  const [expandedOperations, setExpandedOperations] = useState<ReadonlySet<string>>(new Set());
  const toggleOperation = (id: string) => setExpandedOperations(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const workflowMap = useMemo(() => {
    const automatic = new Map(diagrams.map(m => [m.id, m]));
    let bound: Map<string, (typeof diagrams)[number]> | undefined;
    return (id: string) => {
      const placed = automatic.get(id);
      if (placed) return placed;
      bound ??= new Map(boardMaps(snapshot, layout, workflowRuns, savedConversations.kinds).map(m => [m.id, m]));
      return bound.get(id);
    };
  }, [diagrams, snapshot, layout, workflowRuns, savedConversations.kinds]);
  const keptZones = useMemo(() => {
    const ids = new Set([...savedZones, ...board.zoneIds, ...notes.zoneIds]);
    for (const map of diagrams) ids.add(map.zone);
    for (const run of snapshot?.runs ?? []) {
      if (run.board) { ids.add(run.board.zoneId); ids.add(`folder:${run.folder}`); }
    }
    const folders = new Set(threads?.map((t) => t.folder));
    for (const zone of layout?.zones ?? []) if (zone.folder !== null && folders.has(zone.folder)) ids.add(zone.id);
    return ids;
  }, [diagrams, savedZones, board.zoneIds, notes.zoneIds, layout?.zones, threads, snapshot?.runs]);
  const activity = useMemo(() => zoneActivity(sessions, layout), [sessions, layout]);
  const groups = useMemo(() => boardSessions && layout ? zonesWithCards(boardSessions, layout, keptZones, activity) : [], [boardSessions, layout, keptZones, activity]);
  const scope = useZoneFocus(groups, !!layout && !!boardSessions, send, activity);
  const links = useMemo(() => linesOf(snapshot?.runs?.filter(run => !run.board)), [snapshot?.runs]);
  const waits = useMemo(() => cardWaits(snapshot?.runs), [snapshot?.runs]);
  const conversations = useMemo(() => {
    const pins = chatPins(savedConversations, boardSessions, projectIds, waits);
    return pins === savedConversations.pins ? savedConversations : { ...savedConversations, pins };
  }, [savedConversations, boardSessions, projectIds, waits]);
  useEffect(() => adoptStartedPlans(snapshot?.runs), [snapshot?.runs, conversations.messages]);
  const keep = useMemo(() => {
    const ids = new Set(threads?.map((t) => t.sessionId));
    for (const pinned of conversations.pins) ids.add(pinned);
    for (const run of snapshot?.runs ?? []) if (run.node && run.status !== 'started') ids.add(run.node);
    if (selectedId !== null) ids.add(selectedId);
    return ids;
  }, [threads, selectedId, conversations.pins, snapshot?.runs]);
  const cardSlots = useCardSlots({ links, groups, layout, send, now, keep, messages: conversations.messages, pins: conversations.pins, opened: conversations.opened });
  const tidyZoneCards = (zoneId: string) => {
    const t = cardSlots.tidy(zoneId);
    if (t === null) return;
    const name = zones.find(z => z.id === zoneId)?.name ?? 'Zone';
    const restore = cardSlots.undo;
    undo.offer({ message: `${name} tidied`, cardsIn: zoneId, restore: () => restore(t) });
  };
  const zones = groups.map((g) => g.zone);
  const draftZone = selectedId?.startsWith('@project:') ? zones.find(z => projectDraftId(z.id) === selectedId && z.kind === 'folder') : undefined;
  const draftCwd = draftZone ? draftZone.path ?? zoneFolder(draftZone, sessions ?? []) : null;
  const projectDraftOpen = !!draftCwd;
  const legacyInfo = useAgentInfo(projectDraftOpen || (agentOpen && !globeChats));
  const agentInfo = globeChats && !projectDraftOpen ? { connection: parseBackendKey(backend)?.connection ?? 'claude-login' as const, available: !!backend,
    reason: backend ? null : checkingLogin ? 'Checking subscription sign-in…' : 'Set up and enable a backend in Settings.' } : legacyInfo;
  // Removed folder zones that are off the canvas now (the search box finds only what is on it).
  const removedZones = layout?.zones.filter((z) => z.kind === 'folder' && z.hiddenAt !== undefined && !zones.some((s) => s.id === z.id)) ?? [];

  useEffect(() => {
    document.title = pageTitle(waiting, connected);
  }, [waiting, connected]);

  // Opening a chat or going back to the canvas is a history step, so the mouse's Back and Forward
  // buttons walk it. A chat that is gone (or a malformed hash) is corrected in place, not added.
  const loaded = snapshot !== null;
  useEffect(() => {
    if (!loaded) return;
    const hash = hashFor(starting || agentOpen || projectDraftOpen || planOpen ? selectedId : chatId);
    if (window.location.hash !== hash) window.history.replaceState(window.history.state, '', urlWithHash(hash));
  }, [loaded, chatId, agentOpen, projectDraftOpen, planOpen, selectedId, starting]);

  // Opening a finished session is seeing it: its "Done" clears. One that finishes while its chat
  // is open counts too, but only once the window is in front, so work done in the background
  // still announces itself. The clear waits until the chat is left (closed, or another opened) or
  // the canvas beside it is pressed, so the card does not re-sort or move while it is being read.
  // Approvals, questions and terminal prompts stay until answered.
  const shownSession = selected ?? (agent !== null && agent.id === agentId ? agent : null);
  const doneOpen = shownSession !== null && isDone(shownSession) ? shownSession.id : null;
  // The finished session whose Done clears when its chat is left (read when focus returns on close).
  const clearing = useRef<string | null>(null);
  useEffect(() => {
    if (doneOpen === null) return;
    let seen = false;
    // The Done is cleared already: the chat can stay open without the card announcing itself again.
    let checked = false;
    const look = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      seen = true;
      clearing.current = doneOpen;
    };
    look();
    // Turning back to the canvas with the chat still open is seeing it too: the press checks the
    // Done off, so the card is free to leave the queue and take its place among the quiet ones.
    // The clear waits for the release, so a card picked up to be moved does not re-sort mid-drag.
    const el = workspace.current;
    const check = () => {
      window.removeEventListener('pointerup', check);
      window.removeEventListener('pointercancel', check);
      if (checked) return;
      checked = true;
      markSeen([doneOpen]).catch(() => {});
    };
    const onPress = (e: PointerEvent) => {
      if (e.button !== 0 || checked) return;
      // Reading this session's own preview, on the board or beside it, is not turning away from it.
      if (e.target instanceof Element && e.target.closest('.board-preview, .preview-window, .log-button')) return;
      // The card this press lands on is the return target, as it is when the chat closes.
      clearing.current = doneOpen;
      window.addEventListener('pointerup', check, { once: true });
      window.addEventListener('pointercancel', check, { once: true });
    };
    el?.addEventListener('pointerdown', onPress, true);
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      el?.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', check);
      window.removeEventListener('pointercancel', check);
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
      if (clearing.current === doneOpen) clearing.current = null;
      if (seen && !checked) markSeen([doneOpen]).catch(() => {});
    };
  }, [doneOpen]);

  /** Shows a chat (or the canvas with null). */
  const show = useCallback((id: string | null) => {
    if (id !== null && !id.startsWith('launch:')) recordOpened(id);
    setSelectedId(id);
  }, []);
  const go = useCallback((id: string | null) => {
    const hash = hashFor(id);
    if (window.location.hash !== hash) window.history.pushState({ depth: historyDepth(window.history.state) + 1 }, '', urlWithHash(hash));
    show(id);
  }, [show]);

  useEffect(() => {
    const onPop = () => {
      const id = idFromHash(window.location.hash);
      // The request may have resolved while the owner was in a different chat.
      const confirmed = id?.startsWith('launch:') && [...launches.keys].find(([, key]) => key === id)?.[0];
      show(confirmed || id);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [show, launches.keys]);

  // Replace the unsent chat's history entry with its durable provider id. A late reply
  // must never reopen a chat the owner has already left.
  const enterLiveChat = useCallback((id: string) => {
    if (!selectedId || idFromHash(window.location.hash) !== selectedId) return;
    if (selectedId.startsWith('@project:')) {
      const opening = composerDraft('project-start:' + selectedId.slice('@project:'.length));
      if (opening.read().draft.noteId && !opening.read().pending) opening.confirm(id);
    }
    window.history.replaceState(window.history.state, '', urlWithHash(hashFor(id)));
    setStartedId(id);
    setOpener(old => old?.id === selectedId ? { ...old, id } : old);
    show(id);
  }, [selectedId, show]);

  useEffect(() => {
    if (!draftCwd) return;
    let live = true;
    newSessionBridge.projectChat(draftCwd).then(id => {
      if (live && id) enterLiveChat(id);
    }).catch(() => {}); // The first send reports an unavailable folder in the composer.
    return () => { live = false; };
  }, [draftCwd, enterLiveChat]);

  // The canvas agent's open_session: what the search box's jump does, a click on the card plus the
  // view travelling to it. The panel's mode is kept, as when a chat moves between sessions.
  useEffect(() => agentBridge.onOpenSession((id) => { go(id); setRequest({ kind: 'card', id }); }), [go]);

  // A zone the owner just created is shown as soon as it arrives.
  useEffect(() => {
    if (!zonesBeforeCreate || !layout) return;
    const created = layout.zones.find((z) => z.kind === 'custom' && !zonesBeforeCreate.has(z.id));
    if (!created) return;
    setZonesBeforeCreate(null);
    setRequest({ kind: 'zone', id: created.id });
  }, [layout, zonesBeforeCreate]);

  useEffect(() => {
    if (openPlan?.startedId) enterLiveChat(openPlan.startedId);
    else if (openPlan && startedId === planId) setStartedId(null);
  }, [openPlan, planId, startedId, enterLiveChat]);

  useLayoutEffect(() => {
    if (opening?.id && selectedId === opening.key) enterLiveChat(opening.id);
  }, [opening, selectedId, enterLiveChat]);
  const chatOpen = !!starting || chatId !== null || agentOpen || projectDraftOpen || planOpen;
  // The agent's chat is the panel only, whatever layout the last card's chat was left in.
  const full = chatId !== null && !agentOpen && mode === 'full';
  // However the chat closed (Esc, ×, Back, its session gone), the next one opens as the panel.
  useEffect(() => { if (!chatOpen) setMode('panel'); }, [chatOpen]);
  // The panel's entrance plays when the panel opens (or comes back from full screen), not when
  // one chat takes another's place in it.
  const panelArriving = useArriving(chatOpen && !full, PANEL_ENTER_MS, CHAT_FADE_MS);
  const activeRequest = agentOpen && opener?.requestHistory ? pickedRequest?.id : undefined;
  const cornerOpen = agentOpen && (globeChats ? !archiveId : !activeRequest);
  useLayoutEffect(() => {
    if (chatOpen || !opener) return;
    if (opener.restore) { opener.restore(); setOpener(null); return; }
    // A finished reply leaves the queue as its chat closes. Its canvas card is still a return target.
    const fallback = opener.requestHistory ? 'button.agent-btn' : `[data-card-id="${CSS.escape(opener.id)}"]`;
    const target = opener.trigger.isConnected && opener.trigger.checkVisibility?.() !== false &&
      !opener.trigger.closest('dialog:not([open]), [popover]:not(:popover-open), [inert]') && clearing.current !== opener.id ? opener.trigger
      : workspace.current?.querySelector<HTMLElement>(fallback);
    (target ?? document.querySelector<HTMLElement>('button.jump'))?.focus({ preventScroll: true });
    setOpener(null);
  }, [chatOpen, opener]);
  // Closing is a history step back to the canvas, as opening is one; panel ↔ full screen never is.
  const closeChat = useCallback(() => { go(null); setMode('panel'); }, [go]);
  // Open threads: notes beside the chats that left a question open, dragged into a chat or onto a zone.
  const openThreadCard = useCallback((id: string) => { go(id); setRequest({ kind: 'card', id }); }, [go]);
  const openThreadAgent = useCallback(() => { setAgentPanel(AGENT_PANEL); setMode('panel'); go(AGENT_ID); }, [go]);
  const enterThreadSession = useCallback((id: string) => { setStartedId(id); setMode('panel'); go(id); }, [go]);
  const openThreads = useOpenThreads({
    offerUndo: undo.offer,
    accounts: accounts.railAccounts,
    threads, sessions: sessions ?? undefined, layout: layout ?? undefined, groups, now,
    agentSessionId: agent?.id ?? null,
    openChatId: agentOpen ? agentId : chatId,
    openCard: openThreadCard, openAgent: openThreadAgent, onStarted: enterThreadSession,
  });
  // Each project's mind boards sit in its zone as tiles, edited in place.
  const boardRoots = useMemo(() => {
    const map = new Map<string, string>();
    for (const zone of layout?.zones ?? []) {
      const root = sessions ? zoneFolder(zone, sessions) : null;
      if (root) map.set(zone.id, root);
    }
    return map;
  }, [layout?.zones, sessions]);
  const mindTiles = useMindBoardTiles(boardRoots);
  const zoneItems = useMemo(() => {
    const merged = new Map<string, { width?: number; items: ZoneItem[] }>();
    return (zone: ZoneLayout) => {
      const cached = merged.get(zone.id);
      if (cached && cached.width === zone.size?.width) return cached.items;
      const items = [...board.zoneItems(zone.id), ...notes.zoneItems(zone.id), ...openThreads.zoneItems(zone.id), ...(runBoard.zoneItems.get(zone.id) ?? []),
        ...mindTiles.zoneItems(zone.id, zone.size && zone.size.width - 32)];
      for (const map of diagrams) if (map.zone === zone.id) {
        const available = zone.size && zone.size.width - 32;
        const rows = currentSteps(map).length;
        const activityHeight = Math.min(rows, 3) * 36 + (rows > 3 ? 18 : 0);
        const compact = !expandedOperations.has(map.id);
        const size = map.history ? { width: Math.min(available ?? 334, 334), height: 46 }
          : compact ? { width: Math.min(available ?? 360, 360), height: 102 + activityHeight }
          : mapTileSize(map.steps, available);
        if (!map.history && !compact) size.height += activityHeight;
        items.push({ id: map.id, automatic: true, col: 0, top: 0, ...size,
          node: <div className="wf-map-tile" style={size}><WidgetContentView place="note" content={{ blocks: [{ type: 'workflow_map', id: map.id }] }} /></div> });
      }
      merged.set(zone.id, { width: zone.size?.width, items });
      return items;
    };
  }, [diagrams, expandedOperations, board.zoneItems, notes.zoneItems, openThreads.zoneItems, runBoard.zoneItems, mindTiles.zoneItems]);
  const openRequest = (task: AgentRequest, trigger?: HTMLButtonElement) => {
    if (trigger && activeRequest === task.id) { closeChat(); return; }
    if (trigger) setOpener({ id: AGENT_ID, trigger, keyboard: trigger.matches(':focus-visible'), requestHistory: true });
    if (globeChats) {
      const owner = Object.keys(globeChats).find(c => globeChats[c]?.id === task.thread);
      if (owner) pickBackend(owner);
      else setArchiveId(task.thread);
    }
    setPickedRequest({ ...task });
    setAgentPanel(afterStart(task.thread));
    setMode('panel');
    go(AGENT_ID);
  };
  useEffect(() => { if (pickedRequest && agentId !== pickedRequest.thread) setPickedRequest(undefined); }, [agentId, pickedRequest]);
  /** Shows the agent's conversation on another backend (a moon, a request), moving nothing. */
  const pickBackend = (key: BackendKey) => {
    const b = parseBackendKey(key);
    if (!b) return;
    setArchiveId(undefined);
    setPickedRequest(undefined);
    setAgentPanel(AGENT_PANEL);
    setSelectionError('');
    const pick = ++selectionVersion.current;
    setPendingBackend(key);
    void saveSettings({ agentConnection: b.connection, agentProfile: b.agent ?? null }).catch(e => {
      if (pick === selectionVersion.current) setSelectionError(String(e));
    }).finally(() => { if (pick === selectionVersion.current) setPendingBackend(undefined); });
    setMode('panel');
    go(AGENT_ID);
  };
  /** Switch subscription: the agent's conversation moves to that login (main carries it over and
      selects the backend); with no conversation yet, the agent simply starts there. */
  const switchBackend = (c: BackendChoice, resume = false) => {
    const from = canonicalId;
    if (!from || archiveId) { pickBackend(c.key); return; }
    setSelectionError('');
    const pick = ++selectionVersion.current;
    setMode('panel');
    go(AGENT_ID);
    // The panel stays on the conversation until main has moved it, then follows the new selection.
    void agentBridge.switchTo(from, c.key, resume)
      .then(() => readSettings(true))
      .catch(e => { if (pick === selectionVersion.current) setSelectionError(e instanceof Error ? e.message : String(e)); });
  };
  const backendMenu: BackendMenu | undefined = globeChats && { selected: backend, chats: globeChats, conversation: canonicalId ?? undefined,
    selectedName: backend ? backendLabel(backend) : undefined, label: backendLabel, accounts: accounts.accounts, now,
    pick: switchBackend, settings: openBackendSettings,
    history: snapshot?.agentThreads?.filter(t => !Object.values(globeChats).some(chat => chat?.id === t.id)),
    archived: archiveId, readHistory: id => { setPickedRequest(undefined); setArchiveId(id); } };
  /** The orb, or ⌘J: opens the agent's panel (focus goes back to the orb when it closes), or closes it. */
  const toggleAgent = useCallback((keyboard: boolean) => {
    if (cornerOpen) { closeChat(); return; }
    if (archiveId || activeRequest) { setArchiveId(undefined); setPickedRequest(undefined); setAgentPanel(AGENT_PANEL); }
    const trigger = document.querySelector<HTMLElement>('button.agent-btn');
    if (trigger) setOpener({ id: AGENT_ID, trigger, keyboard });
    setMode('panel');
    go(AGENT_ID);
  }, [cornerOpen, archiveId, activeRequest, closeChat, go]);

  // ⌘N starts a session anywhere, and ⌘J opens or closes the canvas agent. Esc steps back: full screen → panel → canvas. F fits while
  // the canvas is in view, unless the key was pressed in the panel. Fields, open menus, a focused
  // approval card and an open dialog handle their own keys first.
  const modalOpen = newSession !== null || profileOpen || permissionsOpen;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modalOpen || (e.target instanceof Element && e.target.closest('dialog'))) return;
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setNewSession({ cwd: scope.current && sessions ? zoneFolder(scope.current.zone, sessions) : null, project: scope.current?.zone ?? null });
        return;
      }
      if (isAgentShortcut(e)) {
        e.preventDefault();
        if (agentOpen) closeChat();
        else toggleAgent(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === 'Escape' && document.querySelector('[popover]:popover-open')) return;
      if (explorerId !== null && !chatOpen && e.key === 'Escape') {
        e.preventDefault();
        closeExplorer();
        return;
      }
      if (chatOpen && e.key === 'Escape') {
        e.preventDefault();
        if (full) setMode('panel'); else closeChat();
        return;
      }
      if (full || inChat(e.target)) return;
      if (e.key === 'Escape' && scope.current && !document.querySelector('.linked-view, [role="dialog"], .menu.zones-menu')) {
        e.preventDefault(); scope.choose(null); return;
      }
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); setRequest({ kind: 'fit' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [agentOpen, chatOpen, full, modalOpen, closeChat, toggleAgent, explorerId, closeExplorer, scope, sessions]);

  const boardPin = boardPins.find(p => p.session === boardSession && (!scope.current || scope.current.zone.id === p.zone) && zones.some(z => z.id === p.zone));
  const shownBoardPin = full && chatId !== boardPin?.session ? undefined : boardPin;
  const pinned = shownBoardPin?.session ?? pinnedPreview;
  // The chat's own preview shows while its slot is there and the chat wants it: full screen, or
  // opened with its toggle. Checked here too because the slot is the last chat's for one render
  // after a switch, and a collapsed chat's preview mounting even then would empty the live page.
  const previewId = pinned ?? (previewSlot && chatId !== null && (full || previewOpen.has(chatId)) ? chatId : null);
  const previewSession = sessions?.find(s => s.id === previewId);
  const openBoardPreview = (pin: BoardPreview) => {
    restoreBoardPage(pin);
    setPinnedPreview(null);
    setBoardSession(pin.session);
    setMode('panel');
  };
  const saveBoardPreview = (pin: BoardPreview) => {
    setBoardPins(prev => [...prev.filter(p => p.session !== pin.session), pin]);
    openBoardPreview(pin);
    setRequest({ kind: 'zone', id: pin.zone });
  };
  const resizePanel = (w: number | null, done: boolean) => {
    setPanelWidth(w);
    if (done) savePanelWidth(w);
  };

  // The mouse's Back and Forward buttons step through the chats opened, as in a browser. The press
  // is swallowed too, so nothing under the pointer takes it as a click. An open dialog keeps its place.
  useEffect(() => {
    const swallow = (e: MouseEvent) => { if (historyStep(e.button) !== null) e.preventDefault(); };
    const onUp = (e: MouseEvent) => {
      const step = historyStep(e.button);
      if (step === null) return;
      e.preventDefault();
      if (modalOpen) return;
      // Back from a chat with no earlier step here (the window opened on it) closes the chat.
      if (step < 0 && chatOpen && historyDepth(window.history.state) === 0) closeChat();
      else if (step < 0) window.history.back(); else window.history.forward();
    };
    window.addEventListener('mousedown', swallow);
    window.addEventListener('auxclick', swallow);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousedown', swallow);
      window.removeEventListener('auxclick', swallow);
      window.removeEventListener('mouseup', onUp);
    };
  }, [modalOpen, chatOpen, closeChat]);

  const selectFromCanvas = useCallback((id: string, trigger: HTMLElement, keyboard: boolean) => {
    if (trigger.dataset.archivedSession === id || rawSessions?.some(s => s.id === id)) primeChat(id);
    if (trigger.dataset.archivedSession === id) setStartedId(id);
    setOpener({ id, trigger, keyboard });
    go(id);
  }, [go, rawSessions]);
  /** A new session in a zone's folder (its "+", or the rail filtered to it), or in the latest folder. */
  // The project explorer: one zone's folder at a time; its Files button again, Esc or × closes it.
  const explorerZone = explorerId !== null ? zones.find((z) => z.id === explorerId) : undefined;
  const explorerRoot = explorerZone && sessions ? zoneFolder(explorerZone, sessions) : null;
  const toggleExplorer = (zone: ZoneLayout) => setExplorerId((id) => (id === zone.id ? null : zone.id));
  const startIn = useCallback((zone: ZoneLayout | null) => setNewSession({ cwd: zone && sessions ? zoneFolder(zone, sessions) : null, project: zone }), [sessions]);
  const openBoardChat = useCallback((id: string, trigger: HTMLElement, keyboard: boolean) => {
    setMode('panel');
    selectFromCanvas(id, trigger, keyboard);
    setRequest({ kind: 'card', id, focus: false });
  }, [selectFromCanvas]);

  const boardChatLinks = useSessionLinks(rawSessions ?? [], openBoardChat);

  // The preview leaves as the panel does: it stays for its exit, with the props it closed with.
  const preview = useLingering(previewId && workspace.current && area.current ? (
    <PreviewWorkspace
      key={previewId} session={previewId} title={previewSession ? titleOf(previewSession) : boardPin?.title ?? 'Preview'}
      boardPin={shownBoardPin} boardSlot={shownBoardPin ? boardSlot : null} zones={zones} onAddToBoard={saveBoardPreview}
      onBoardSize={size => setBoardPins(prev => prev.map(p => p.session === previewId ? { ...p, ...size } : p))}
      onBoardSlot={slot => setBoardPins(prev => prev.map(p => p.session === previewId ? { ...p, outside: undefined, resizedAt: undefined, ...slot } : p))}
      onBoardAddress={address => setBoardPins(prev => prev.map(p => p.session === previewId ? { ...p, address } : p))}
      onBoardTab={tab => setBoardPins(prev => prev.map(p => p.session === previewId ? { ...p, tab } : p))}
      workspace={workspace.current} area={area.current} fullSlot={full ? previewSlot : null}
      view={view} selection={previewSelection} onSelect={setPreviewSelection}
      onPlace={() => { setBoardSession(null); setPinnedPreview(previewId); setMode('panel'); }}
      onHide={() => { setBoardSession(null); setPinnedPreview(null); choosePreview(previewId, false); }}
    />
  ) : null, CHAT_EXIT_MS, CHAT_FADE_MS);
  // Every side panel enters and leaves with the chat's slide (sidePanel.css, motion.css).
  const previewArriving = useArriving(previewId !== null, PANEL_ENTER_MS, CHAT_FADE_MS);
  const explorerArriving = useArriving(!!(explorerZone && explorerRoot), PANEL_ENTER_MS, CHAT_FADE_MS);
  // A board tile that is leaving keeps its place in the zone until it has gone.
  const leavingTile = preview?.props.closing && preview.props.boardPin ? preview.props.boardPin.session : null;

  const previewRow = (pin: BoardPreview) => (
    <div className="board-preview" key={pin.session} data-no-pan="" data-preview-session={pin.session}>
      <BoardPreviewRow title={pin.title} onOpen={() => openBoardPreview(pin)}
        onRemove={() => setBoardPins(prev => prev.filter(p => p.session !== pin.session))} />
    </div>
  );
  const closedPins = (zone: ZoneLayout) => boardPins.filter(p => p.zone === zone.id && p.session !== boardPin?.session && p.session !== leavingTile);
  const focusedItems = useMemo(() => {
    const zone = scope.current?.zone;
    if (!zone) return zoneItems;
    const rows = closedPins(zone).map((pin): ZoneItem => ({
      id: 'preview-row:' + pin.session, col: 0, top: pin.top, left: pin.left, outside: pin.outside,
      automatic: !pin.outside, width: 232, height: 36,
      node: <div style={{ width: 232 }}>{previewRow(pin)}</div>,
      onPlace: place => setBoardPins(prev => prev.map(p => p.session === pin.session
        ? { ...p, outside: undefined, resizedAt: undefined, ...place } : p)),
    }));
    if (!rows.length) return zoneItems;
    const items = [...zoneItems(zone), ...rows];
    return (z: ZoneLayout) => z.id === zone.id ? items : zoneItems(z);
  }, [scope.current, boardPins, boardPin, leavingTile, zoneItems]);

  // The chat sits in the page's grid beside the canvas (as the panel) or over everything (full
  // screen); either way it stays this element's child, so changing layout never remounts it.
  // A voice call with the canvas agent (web/src/voice): it can glide the canvas to what it talks
  // about, and talks in the agent's conversation.
  const travel = (t: Target | 'fit') => {
    if (t === 'fit') { setRequest({ kind: 'fit' }); return; }
    if (t.kind === 'session') setRequest({ kind: 'card', id: t.id, focus: false });
    else if (t.kind === 'zone') setRequest({ kind: 'zone', id: t.id });
    else if (t.kind === 'note' || t.kind === 'image') setRequest({ kind: 'item', id: t.id });
    else if (t.kind === 'preview') {
      const pin = boardPins.find(p => p.session === t.id);
      if (pin) setRequest({ kind: 'zone', id: pin.zone });
    }
  };
  const callInputs: CallInputs = {
    snapshot, layout, previews: boardPins,
    agentChatId: globeChats ? canonicalId : selectedThread,
    travel,
    onAgentStarted: (id) => setAgentPanel(afterStart(id)),
  };
  const appClass = `app${connected ? '' : ' is-stale'}${chatOpen ? ' has-panel' : ''}${full ? ' is-under' : ''}${panelArriving ? ' is-panel-opening' : ''}${previewArriving ? ' is-preview-opening' : ''}${explorerArriving ? ' is-explorer-opening' : ''}`;
  // The canvas agent's hands on the screen (web/src/agui, docs/agui.md).
  const uiControls: UiControls = {
    selectedId, agentOpen, mode, panelWidth, explorerId, previewId, settingsOpen: profileOpen,
    openAgent: openThreadAgent,
    openSession: (id) => { setStartedId(id); go(id); setRequest({ kind: 'card', id, focus: false }); },
    closeChat,
    setMode,
    setPanelWidth: (w) => resizePanel(w, false),
    setExplorer: setExplorerId,
    setSettings: setProfileOpen,
    showPreview: choosePreview,
    travel,
    view: () => view.transform,
    restoreView: (t) => view.glideTo(t),
  };
  const widgetData: WidgetData = {
    workflowMap, expandedOperations, toggleOperation, openWorkflowChat: enterThreadSession,
    snapshot, layout, now,
    ask: (text) => {
      const id = globeChats ? canonicalId : selectedThread;
      if (id) void chatBridge.send(id, text, []); else void startAgent(text, []);
      openThreadAgent();
    },
  };
  const activityLog = (sessionsVisible: boolean) => <ActivityLogMenu sessionsVisible={sessionsVisible}
    entries={snapshot?.activityLog ?? []}
    sessions={sessions}
    agent={agent}
    projectIds={projectIds}
    onOpen={(id, trigger, keyboard, restore) => {
      const target = id === agent?.id ? AGENT_ID : id;
      if (target !== AGENT_ID) setRequest({ kind: 'card', id, focus: false });
      if (target === AGENT_ID) setAgentPanel(AGENT_PANEL);
      setMode('panel');
      setOpener({ id: target, trigger, keyboard, restore });
      go(target);
    }}
  />;
  const globeDraft = (globeChats ? canonicalId : agentChatId(agentPanel, agent)) ?? `agent-start:${backendMenu?.selected ?? 'default'}`;
  const stageNote = useCallback((id: string, destination: string) => {
    const globe = destination === AGENT_ID;
    const projectStart = destination.startsWith('@project:');
    const key = globe ? globeDraft
      : projectStart ? 'project-start:' + destination.slice('@project:'.length) : destination;
    const editor = composerDraft(key);
    if (editor.read().draft.noteId && editor.read().draft.noteId !== id) {
      setArchiveError('Remove the note already attached to this composer before adding another.');
      return;
    }
    editor.edit({ noteId: id });
    if (globe) { setArchiveId(undefined); setPickedRequest(undefined); }
    else if (!projectStart && destination !== agentId) setStartedId(destination);
    setMode('panel');
    go(globe || destination === agentId ? AGENT_ID : destination);
  }, [agentId, globeDraft, go]);
  const projectChats = snapshot?.projectChats;
  const handoff = useMemo<NoteHandoff>(() => ({
    find: id => notes.notes.find(n => n.id === id),
    openSource: id => {
      const note = notes.notes.find(n => n.id === id);
      if (!note) return;
      if (scope.current && scope.current.zone.id !== note.place.zone) scope.choose(note.place.zone);
      setMode('panel');
      setRequest({ kind: 'item', id });
    },
    stage: stageNote,
    destinations: [{ id: AGENT_ID, label: 'Canvas agent' }, ...groups.flatMap(({ zone }) => {
      const cwd = zone.kind === 'folder' && (zone.path ?? zoneFolder(zone, sessions ?? []));
      if (!cwd) return [];
      const id = projectChats?.[cwd] ?? projectDraftId(zone.id);
      return archivedChats && Object.hasOwn(archivedChats, id) ? [] : [{ id, label: zone.name + ' orchestrator' }];
    })],
  }), [notes.notes, stageNote, groups, sessions, projectChats, archivedChats, scope]);
  return (<ZoneFocus.Provider value={scope}><NoteHandoffContext.Provider value={handoff}><AguiProvider><CallProvider inputs={callInputs}>
    <UiController controls={uiControls} snapshot={snapshot} layout={layout} previews={boardPins} />
    <WidgetDataProvider value={widgetData}>
    <CallKeeper panelOpen={agentOpen} openPanel={openThreadAgent} />
    <div className={appClass} data-note-appearance={noteAppearance} data-glass-zones={glassZones || undefined}
      style={{ '--panel-w': panelWidthCss(panelWidth) } as CSSProperties}>
      <div className="app-under" inert={full} aria-hidden={full || undefined}>
        <SessionLinksContext.Provider value={boardChatLinks}><BoardShell
          activityLog={activityLog}
          onBoard={() => { closeChat(); scope.choose(null); }}
          accountsReadAt={accounts.readAt}
          refreshAccounts={accounts.refresh}
          sidebar={sessions && layout && <Rail sessions={sessions} layout={layout} projectIds={projectIds} waits={waits} pins={conversations.pins}
            currentId={selectedId ?? ''} now={now} onOpen={openBoardChat}
            onNewSession={startIn} />}
          projectIds={projectIds}
          active={!full}
          sessions={sessions}
          connected={connected}
          groups={groups}
          onJump={openBoardChat}
          onSearchHits={setSearchHits}
          zones={zones}
          onCentreZone={(id) => { if (scope.current) scope.choose(id); else setRequest({ kind: 'zone', id }); }}
          boardItems={board.items}
          notes={notes.notes}
          onCentreItem={(id) => setRequest({ kind: 'item', id })}
          onCreateZone={(name) => {
            setZonesBeforeCreate(new Set(layout?.zones.map((z) => z.id) ?? []));
            send({ type: 'createZone', name }).catch(() => setZonesBeforeCreate(null));
          }}
          updateSessions={rawSessions}
          updateRuns={snapshot?.runs}
          archivedChats={archivedChats}
          onRestoreChat={id => {
            send({ type: 'archiveChat', id, title: null }).catch(() => setArchiveError('Could not restore the chat.'));
          }}
          removedZones={removedZones}
          onDeleteZone={(id) => {
            const custom = layout?.zones.find((z) => z.id === id)?.kind === 'custom';
            send(custom ? { type: 'deleteZone', id } : { type: 'hideZone', id, at: Date.now() }).catch(() => {});
          }}
          onRestoreZone={(id) => { send({ type: 'hideZone', id, at: null }).catch(() => {}); }}
          onMarkAllSeen={() => { markSeen(replyIds(sessions ?? [])).catch(() => {}); }}
          onTidy={mode => setRequest({ kind: 'tidy', mode })}
          view={view}
          onResetZoom={() => view.zoomTo(1)}
          onFit={() => setRequest({ kind: 'fit' })}
          onNewSession={() => startIn(scope.current?.zone ?? null)}
          accounts={accounts.railAccounts}
          onProfile={() => setProfileOpen(true)}
          update={appUpdate}
          onUpdate={() => updateApp('start')}
          onInstallNow={() => { updateApp('install-now').catch(() => {}); }}
          onCancel={() => { updateApp('cancel').catch(() => {}); }}
          limit={activeLimit(agent ? [...(sessions ?? []), agent] : sessions ?? [], Math.max(now, Date.now()))}
          now={Math.max(now, Date.now())}
        >
        <div className="canvas-area" ref={area}>
          <Lingering ms={CHAT_EXIT_MS} reducedMs={CHAT_FADE_MS}>
            {explorerZone && explorerRoot && <Explorer key={explorerRoot} zone={explorerZone} root={explorerRoot} onClose={closeExplorer}
              onOpenChat={id => { setStartedId(id); setMode('panel'); go(id); }} />}
          </Lingering>
          <main
          ref={workspace}
          className="workspace"
          aria-label="Canvas"
          // The board moves by transform only; a focused card must not scroll the workspace itself.
          onScroll={(e) => e.currentTarget.scrollTo(0, 0)}
        >
            <div ref={grid} className="workspace-grid" aria-hidden="true" />
            {snapshot && sessions && layout && (
              <RunBoard.Provider value={runBoard.context}><Canvas
                conversations={conversations}
                groups={groups}
                sessions={boardSessions ?? sessions}
                layout={layout}
                selectedId={selectedId}
                now={now}
                onArchive={(id, title) => {
                  if (selectedId === id) closeChat();
                  send({ type: 'archiveChat', id, title: title.slice(0, 240) }).catch(() => setArchiveError('Could not archive the chat.'));
                }}
                onSelect={selectFromCanvas}
                onLayoutOp={send}
                onNewSession={startIn}
                onNewLinkedSession={(from, zoneId) => {
                  const source = sessions.find(s => s.id === from);
                  if (!source) return;
                  const zone = groups.find(g => g.zone.id === zoneId)?.zone;
                  const cwd = (zone && zoneFolder(zone, sessions)) || source.cwd || null;
                  setNewSession({ cwd, after: { id: from, name: titleOf(source) } });
                }}
                onExplore={toggleExplorer}
                exploringId={explorerZone && explorerRoot ? explorerZone.id : null}
                boardPreviews={zone => zone.id !== scope.current?.zone.id && closedPins(zone).map(previewRow)}
                // The open preview (or one playing its exit) takes a slot among the cards.
                boardTile={zone => {
                  const pin = boardPins.find(p => p.zone === zone.id && (p.session === boardPin?.session || p.session === leavingTile));
                  return pin ? { col: pin.col, left: pin.left, outside: pin.outside, resizedAt: pin.resizedAt, top: pin.top, width: pin.width, height: pin.height, node: <div ref={setBoardSlot} data-no-pan="" data-preview-session={pin.session} /> } : null;
                }}
                projectChats={snapshot.projectChats}
                orchestratorBoxes={orchestratorBoxes}
                runs={snapshot.runs}
                plans={snapshot.plans}
                workerAssignments={snapshot.workerAssignments}
                appVersion={snapshot.appVersion}
                view={view}
                request={request}
                onRequestDone={() => setRequest(null)}
                generatedAt={snapshot.generatedAt}
                onTidied={onTidied}
                cardSlots={cardSlots.shown}
                onTidyZone={tidyZoneCards}
                onPlaceCard={(zone, ...args) => {
                  undo.invalidateCards(zone);
                  cardSlots.move(zone, ...args);
                }}
                onFrameCard={(zone, ...args) => {
                  undo.invalidateCards(zone);
                  cardSlots.frame(zone, ...args);
                }}
                search={searchHits}
                zoneItems={focusedItems}
                freeItems={board.freeItems || notes.freeItems || openThreads.freeItems ? <>{board.freeItems}{notes.freeItems}{openThreads.freeItems}</> : null}
                dropZone={board.dropZone}
              /></RunBoard.Provider>
            )}
            <div className="agent-travel">
              <CallAgentButton backend={globeChats ? parseBackendKey(backend)?.connection : undefined} orb={orbState(agent ?? (canonical?.state ? { state: canonical.state, need: canonical.need ?? null } : null), connected)} open={cornerOpen} onToggle={toggleAgent} />
              <>{backendMenu ? <BackendMoons menu={backendMenu} open={c => { const trigger = document.querySelector<HTMLButtonElement>('.agent-btn');
                if (trigger) setOpener({ id: AGENT_ID, trigger, keyboard: true });
                pickBackend(c); trigger?.focus({ preventScroll: true }); }} /> : <RequestGlobes activeId={activeRequest} requests={snapshot?.agentRequests} onPick={openRequest} />}</>
              {selectionError && <span className="undo-toast" role="alert">{selectionError}</span>}
            </div>
            {archiveError && <div className="undo-toast" role="alert">
              <span>{archiveError}</span><button type="button" className="menu-btn" onClick={() => setArchiveError('')}>Dismiss</button>
            </div>}
            {board.overlay}
            {notes.overlay}
            {mindTiles.overlay}
            <BoardMenu workspace={workspace} enabled={!full && !modalOpen} onNewNote={notes.createAt} onNewZone={newZoneAt} onNewSession={() => startIn(scope.current?.zone ?? null)} />
            {undo.toast && <UndoToast {...undo.toast} />}
        </main>
          <StageOverlay snapshot={snapshot} layout={layout} previews={boardPins} now={now}
            onOpen={(id) => { go(id); setRequest({ kind: 'card', id, focus: false }); }} />
          <GhostStage />
          <SpeechPredictor />
          {openThreads.toast}
        </div>
        </BoardShell></SessionLinksContext.Provider>
      </div>
      {/* One panel at a time; the one that closes stays for its exit (docs/motion.md). */}
      <Lingering ms={CHAT_EXIT_MS} reducedMs={CHAT_FADE_MS}>
      {starting && !openPlan && <StartingChat key={starting.key} launch={starting} onClose={closeChat}
        width={panelWidth} onResize={resizePanel}
        onEdit={retry => {
          launches.discard(starting.key);
          closeChat();
          setNewSession({ cwd: retry.request.cwd, after: retry.after, retry });
        }}
        onDiscard={() => { launches.discard(starting.key); closeChat(); }} />}
      {openPlan && <PlannedChat run={openPlan} onClose={closeChat} width={panelWidth} onResize={resizePanel} />}
      {draftZone && draftCwd && (
        <AgentStart key={draftCwd} project={draftZone} info={agentInfo}
          onStart={async (text, images, profile, ...source) => {
            const id = await newSessionBridge.projectTask(draftCwd, text, images, profile, ...source);
            enterLiveChat(id);
            return id;
          }}
          onClose={closeChat} panelWidth={panelWidth} onPanelResize={resizePanel} />
      )}
      {agentOpen && agentId === null && (
        <AgentStart key={backend}
          info={agentInfo}
          backends={backendMenu}
          onStart={startAgent}
          onRequest={openRequest}
          requests={snapshot?.agentRequests}
          threads={snapshot?.agentThreads ?? NO_THREADS}
          onPickThread={(id) => setAgentPanel(afterStart(id))}
          now={now}
          onLogIn={openBackendSettings}
          onClose={closeChat}
          panelWidth={panelWidth}
          onPanelResize={resizePanel}
        />
      )}
      {agentId !== null && snapshot && sessions && layout && (
        <ChatScreen
          waits={waits} pins={conversations.pins}
          sessionId={agentId}
          queued={queuedFor(snapshot.runs, agentId)}
          fill={openThreads.fill?.sessionId === agentId ? openThreads.fill : null}
          plan={chatPlan(snapshot, agentId)}
          approvalTask={approvalTask(snapshot, agentId)}
          switches={snapshot.orchestratorSwitches}
          agent={{ backends: backendMenu, session: agent, info: agentInfo, request: pickedRequest, onRequest: openRequest, requests: snapshot.agentRequests, threads: snapshot.agentThreads ?? NO_THREADS, onPickThread: (id) => setAgentPanel(afterStart(id)), onNewConversation: () => setAgentPanel(newConversation()) }}
          mode="panel"
          onMode={setMode}
          panelWidth={panelWidth}
          onPanelResize={resizePanel}
          sessions={sessions}
          layout={layout}
          banners={snapshot.banners}
          now={now}
          onOpen={selectFromCanvas}
          onBack={closeChat}
          onNewSession={startIn}
          accounts={accounts.accounts}
          onProfile={() => setProfileOpen(true)}
        />
      )}
      {chatId !== null && !agentOpen && snapshot && sessions && layout && (
        <ChatScreen
          waits={waits} pins={conversations.pins}
          sessionId={chatId}
          initialSession={opening?.card}
          project={projectConversations?.find(c => c.id === chatId)}
          fill={openThreads.fill?.sessionId === chatId ? openThreads.fill : null}
          queued={queuedFor(snapshot.runs, chatId)}
          plan={chatPlan(snapshot, chatId)}
          reviews={reviews.get(chatId)}
          approvalTask={approvalTask(snapshot, chatId)}
          switches={snapshot.orchestratorSwitches}
          projectIds={projectIds}
          preview={{
            slot: setPreviewSlot, pinned, chosen: previewOpen.has(chatId),
            onToggle: (open) => { setBoardSession(null); setPinnedPreview(null); choosePreview(chatId, open); },
            selection: previewSelection, onSelect: setPreviewSelection,
          }}
          focusHeading={opener?.keyboard && opener.id === chatId ? opener : null}
          mode={mode}
          onMode={setMode}
          panelWidth={panelWidth}
          onPanelResize={resizePanel}
          sessions={sessions}
          layout={layout}
          banners={snapshot.banners}
          now={now}
          onOpen={selectFromCanvas}
          onBack={closeChat}
          onNewSession={startIn}
          accounts={accounts.accounts}
          onProfile={() => setProfileOpen(true)}
        />
      )}
      </Lingering>
      {preview}
    </div>
    {newSession !== null && sessions && layout && (
      <NewSessionDialog
        accounts={accounts.accounts}
        sessions={sessions}
        layout={layout}
        cwd={newSession.cwd}
        project={newSession.project?.kind === 'folder' ? newSession.project : null}
        projectFolders={newSessionProjectFolders}
        after={newSession.after}
        retry={newSession.retry}
        onLaunch={draft => {
          const card = launches.submit(draft);
          setNewSession(null);
          setMode('panel');
          if (scope.current && scope.current.zone.folder !== card.folder) scope.choose('folder:' + card.folder);
          if (document.activeElement instanceof HTMLElement && document.activeElement.closest('dialog')) {
            setOpener({ id: card.id, trigger: document.activeElement, keyboard: true });
          }
          go(card.id);
          setRequest({ kind: 'card', id: card.id, focus: false });
        }}
        onClose={() => setNewSession(null)}
        onStarted={(cardId) => { setNewSession(null); setStartedId(cardId); setMode('panel'); go(cardId); }}
      />
    )}
    {profileOpen && <ProfilePage initialSection={settingsSection} onPermissions={() => setPermissionsOpen(true)} data={accounts} noteAppearance={noteAppearance}
      glassZones={glassZones} onGlassZonesChange={(on) => { setGlassZones(on); saveGlassZones(on); }}
      onNoteAppearanceChange={(value) => { setNoteAppearance(value); saveNoteAppearance(value); }}
      version={snapshot?.appVersion ?? appUpdate.notes?.installed} update={appUpdate}
      onShowUpdate={() => { updateAfterSettings.current = true; }} onClose={() => { showUpdateAfterSettings(); setProfileOpen(false); setSettingsSection(undefined); }}
      canOpenChat={(id) => snapshot?.sessions.some((s) => s.id === id) ?? false}
      onOpenChat={(id) => { go(id); setRequest({ kind: 'card', id }); }} />}
    <PermissionsSheet accounts={accounts.accounts} open={permissionsOpen} setOpen={setPermissionsOpen}
      blocked={profileOpen || newSession !== null || !connected} />
    </WidgetDataProvider>
  </CallProvider></AguiProvider></NoteHandoffContext.Provider></ZoneFocus.Provider>);
}
