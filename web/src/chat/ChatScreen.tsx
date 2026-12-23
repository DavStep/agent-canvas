import { AccessReview } from '../safety/AccessReview.tsx';
import { composerDraft } from './composerDraft.ts';
import { backendName, DraftConversation, SwitchOrchestrator, WorkerPicker } from './ProjectRouting.tsx';
import { primaryOrchestrator, type OrchestratorSwitch, type ProjectChoice, type ProjectConversation } from '../../../shared/projectConversations.ts';
import { BackendPicker, type BackendMenu } from '../agent/BackendPicker.tsx';
import { AGENT_CONNECTIONS, backendKey, parseBackendKey, providerOf, type BackendChoice } from '../../../shared/agentConnection.ts';
import { SwitchSubscriptionButton } from '../agent/SwitchBackends.tsx';
import { creatureOf } from '../creature/generate.ts';
import { Creature, ProviderDot } from '../creature/Creature.tsx';
// One open chat, in either of two layouts. As a panel docked right of the canvas: a compact
// header (title, meta, actions, Close, Full screen) over the conversation and its composer. Full
// screen: the title bar, the rail of sessions, the conversation, and the preview (Live work and
// Browser) on the right, with the rail and the preview resizable. The conversation is the same
// element in both, so switching keeps the open chat and the composer's draft. App handles Esc:
// full screen → panel → canvas.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import type { AccountsView } from '../../../shared/account.ts';
import { busyElsewhere, type ProviderBanner } from '../../../shared/banners.ts';
import { holdsTurn } from '../../../shared/attention.ts';
import { hasPendingAsk, supportsSteering, type ChatItem, type ChatState, type Provider } from '../../../shared/chat.ts';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import type { AgentThread, Layout, SessionView, ZoneLayout } from '../../../shared/types.ts';
import type { CardWait } from '../links/links.ts';
import { agentBridge, dismissInterruption, markSeen, openExternal, showHost } from '../bridge.ts';
import { continuePrompt, isInterrupted } from '../../../shared/interruption.ts';
import { WorkerRecovery } from './WorkerRecovery.tsx';
import { InterruptionBanner } from './InterruptionBanner.tsx';
import { agentMeta, type AgentInfo } from '../agent/agent.ts';
import { AgentThreads } from '../agent/AgentThreads.tsx';
import { threadTitle } from '../agent/threadTitle.ts';
import { closeMenu, CollapseIcon, MetaLine, PanelHeader } from './PanelHeader.tsx';
import { useCallApi, useCallState } from '../voice/useCall.tsx';
import { AGENT_PLACEHOLDER, CallLayer, MicButton } from '../voice/CallLayer.tsx';
import { attentionOf, orchestratorTitle, titleOf } from '../briefing.ts';
import { usePreviewActivity, type ToolSelection } from '../preview/PreviewWorkspace.tsx';
import { useBrowserPresence } from '../browser/store.ts';
import { MediaSession } from './ChatMedia.tsx';
import { Avatar } from '../profile/ProfilePage.tsx';
import { resumeCommand } from '../resume.ts';
import { useComposerSuggestion } from './composerSuggestion.ts';
import { Composer } from './Composer.tsx';
import { QuestionComposer, useQuestionFlow } from './QuestionComposer.tsx';
import { proseReply } from './questionFlow.ts';
import { alongsideText, hostMeta, moveHereTip, readOnlyPlaceholder, readOnlyText, showLabel, terminalNote } from './host.ts';
import { PanelEdge } from './PanelEdge.tsx';
import { maxPanelWidth } from './panelWidth.ts';
import { usePanelWidths } from './panelWidths.ts';
import { Rail } from './Rail.tsx';
import { ResizeHandle } from './ResizeHandle.tsx';
import { Thread } from './Thread.tsx';
import { SessionLinksContext, useSessionLinks } from './sessionLinks.tsx';
import { chatBlocks, useChat } from './useChat.ts';
import { QueuedMessages } from './QueuedMessages.tsx';
import { matchesReview } from '../../../shared/planReview.ts';
import { WorkerReviews } from '../plans/PlanReview.tsx';
import { useChatPlan } from '../plans/PlanChecklist.tsx';
import type { PlanView, StepView } from '../../../shared/plans.ts';
import { ChatArtifacts } from '../artifacts/ArtifactStrip.tsx';
import type { RunView } from '../../../shared/runs.ts';
import { modelLabel } from '../../../shared/modelLabel.ts';

export const PLUGIN_NOTE = "Desktop-app plugins aren't loaded here";
const NO_ITEMS: ChatItem[] = [];
const PROVIDER_NAME: Record<Provider, string> = { claude: 'Claude', codex: 'Codex' };
const OWNER_WORD = { here: 'here', nobody: 'not open' } as const;

/** The provider's desktop-app link for a session, as the canvas detail panel had it. */
export function openUrlFor(s: Pick<SessionView, 'provider' | 'hostId'>): string | null {
  // An ACP agent has no desktop app to hand the session to.
  if (s.hostId === null || s.provider === 'acp') return null;
  const id = encodeURIComponent(s.hostId);
  return s.provider === 'codex' ? `codex://threads/${id}` : `claude://code/continue?session=${id}`;
}

/** The header's model: the chat's own when open (its menu names aliases), else the card's. */
function headerModel(state: ChatState | null, session: SessionView | undefined | null): string | null {
  if (session?.provider === 'acp') return modelLabel('acp', session.model, session.effort) || 'Not reported';
  const label = state && state.model !== null
    ? modelLabel(state.provider, state.model, state.effort ?? session?.effort, { models: state.models })
    : session ? modelLabel(session.provider, session.model, session.effort) : '';
  return label === '' ? null : label;
}

/** "Show in Terminal": main brings the app the session runs in to the front. */
function ShowInButton({ sessionId, label, className = 'cs-act' }: { sessionId: string; label: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [sessionId]);
  useEffect(() => {
    if (!failed) return;
    const t = setTimeout(() => setFailed(false), 1600);
    return () => clearTimeout(t);
  }, [failed]);
  return (
    <button type="button" role={className === 'cs-menu-item' ? 'menuitem' : undefined} className={className} onClick={() => { showHost(sessionId).catch(() => setFailed(true)); }}>
      {failed ? 'Could not show it' : label}
    </button>
  );
}

/** A session's other actions: in the full screen's bar as words, in the panel's "…" menu as items. */
function HeaderActions({ session, menu }: { session: SessionView; menu?: boolean }) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => { setCopied('idle'); }, [session.id]);
  useEffect(() => {
    if (copied === 'idle') return;
    const t = setTimeout(() => setCopied('idle'), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const url = openUrlFor(session);
  const show = session.owner === 'elsewhere' ? showLabel(session.host) : null;
  const copy = () => {
    navigator.clipboard.writeText(resumeCommand(session)).then(() => setCopied('done'), () => setCopied('failed'));
  };
  const item = menu ? 'cs-menu-item' : 'cs-act';
  const actions = (
    <>
      {show !== null && <ShowInButton sessionId={session.id} label={show} className={item} />}
      {url !== null && (
        // The app hands the link to macOS; the page itself never navigates away.
        <a role={menu ? 'menuitem' : undefined} className={item} href={url} onClick={(e) => { e.preventDefault(); if (menu) closeMenu(e.currentTarget); openExternal(url).catch(() => {}); }}>
          Open in {session.provider === 'acp' ? session.acp?.name : PROVIDER_NAME[session.provider]}
        </a>
      )}
      {session.provider !== 'acp' && <button type="button" role={menu ? 'menuitem' : undefined} className={item} onClick={copy}>
        {copied === 'done' ? 'Copied' : copied === 'failed' ? 'Could not copy' : 'Copy resume command'}
      </button>}
    </>
  );
  return menu ? actions : <div className="cs-actions">{actions}</div>;
}

export type ChatMode = 'panel' | 'full';

/** A window with a pane at its side: the preview that opens beside the chat. */
const PreviewIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M7 2.5v11" /></svg>
);

/** ⇧⌘P shows or hides the open chat's preview, from anywhere on the page (a message field too). */
export function isPreviewShortcut(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'p';
}
export const NO_PREVIEW_TIP = 'No preview yet: it appears once this chat runs a command or opens a page';

export const DRIVING_TIP = 'The agent is driving a browser: show it (⇧⌘P)';

/** The header's preview toggle: pressed while this chat's preview is open; dimmed, and still
    focusable with its reason, while the chat has nothing to show yet. While the agent drives its
    browser behind a closed preview, a dot on it says so (web/src/browser). */
function PreviewToggle({ open, available, driving, onToggle }: { open: boolean; available: boolean; driving: boolean; onToggle(open: boolean): void }) {
  const off = !open && !available;
  const live = driving && !open;
  return (
    <button type="button" className="cs-icon cs-preview-toggle" aria-label="Preview" aria-pressed={open} aria-disabled={off || undefined}
      aria-description={live ? 'The agent is driving a browser' : undefined} data-driving={live || undefined}
      aria-keyshortcuts="Shift+Meta+P" title={off ? NO_PREVIEW_TIP : live ? DRIVING_TIP : `${open ? 'Hide' : 'Show'} preview (⇧⌘P)`}
      onClick={() => { if (!off) onToggle(!open); }}>
      <PreviewIcon />
      {live && <i className="cs-toggle-live" aria-hidden="true" />}
    </button>
  );
}

/** What makes an open chat the canvas agent's: its session (kept out of `sessions`), what it is
    connected to, its threads, and a new thread. Its chat is the panel only: the full screen's
    rail and preview belong to a project's session. */
export interface AgentChat {
  session: SessionView | null;
  info: AgentInfo | null;
  request?: AgentRequest;
  backends?: BackendMenu;
  onRequest?(task: AgentRequest): void;
  requests?: readonly AgentRequest[];
  threads: readonly AgentThread[];
  onPickThread(id: string): void;
  onNewConversation(): void;
}

export interface ChatScreenProps {
  initialSession?: SessionView;
  /** Set when the chat is the canvas agent's rather than a card's. */
  agent?: AgentChat;
  projectIds?: ReadonlySet<string>;
  project?: ProjectConversation;
  pins?: readonly string[];
  waits?: ReadonlyMap<string, CardWait>;
  preview?: {
    slot(el: HTMLDivElement | null): void;
    /** The owner opened this chat's preview (collapsed until they do). */
    chosen: boolean;
    pinned: string | null;
    /** The header's toggle: open shows this chat's preview beside it, closed hides it. */
    onToggle(open: boolean): void;
    selection: ToolSelection;
    onSelect(value: ToolSelection): void;
  };
  /** A fresh request when the chat is opened from a keyboard-focused canvas control. */
  focusHeading?: { id: string } | null;
  sessionId: string;
  /** Docked right of the canvas, or the whole window. */
  mode: ChatMode;
  onMode(mode: ChatMode): void;
  /** The panel's width the owner dragged it to, or null for the default. */
  panelWidth: number | null;
  onPanelResize(width: number | null, done: boolean): void;
  /** Every session, in card order. */
  sessions: SessionView[];
  layout: Layout;
  banners: Record<Provider, ProviderBanner | null>;
  now: number;
  onOpen(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
  /** Closes the chat: "Back to canvas" in full screen, × in the panel. */
  onBack(): void;
  onNewSession(zone: ZoneLayout | null): void;
  /** For the avatar's initial. */
  accounts: AccountsView | null;
  onProfile(): void;
  /** Closed already and only playing its exit (useLingering): unreachable, and marked for motion.css. */
  closing?: boolean;
  /** A text for the composer (an open thread dropped on this chat); a new object fills again. */
  fill?: { text: string; append?: boolean } | null;
  /** Messages queued for this chat while it was busy, next first (QueuedMessages). */
  queued?: RunView[];
  /** The plan this chat posted (web/src/plans), pinned until it settles, then in history. */
  plan?: PlanView;
  reviews?: StepView[];
  approvalTask?: {id:string; title:string};
  /** The orchestrators' moves between subscriptions, newest first. */
  switches?: readonly OrchestratorSwitch[];
}

export function ChatScreen({
  sessionId, initialSession, agent, projectIds, project, pins, waits, preview, focusHeading, mode, onMode, panelWidth, onPanelResize, sessions, layout, banners, now, onOpen, onBack, onNewSession, accounts, onProfile, closing, fill, queued, plan, reviews, approvalTask, switches,
}: ChatScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (focusHeading) heading.current?.focus({ preventScroll: true });
  }, [focusHeading]);
  const [projectModel, projectEffort] = project?.profile?.split('|') ?? [];
  const projectOrchestrator = projectIds?.has(sessionId);
  const projectEditor = useMemo(() => project ? composerDraft(sessionId) : undefined, [sessionId, !!project]);
  const chat = useChat(sessionId);
  const checklist = useChatPlan(plan, onOpen);
  const { state, send } = chat;
  // ⇄ picked an orchestrator with no conversation yet: the chat shows it, empty, until its first
  // message starts it and opens the new conversation here. Opening another chat leaves it.
  const [drafting, setDrafting] = useState<{ from: string; choice: ProjectChoice }>();
  const draft = project && drafting?.from === sessionId ? drafting.choice : undefined;
  const switchButton = useRef<HTMLButtonElement>(null);
  const sessionLinks = useSessionLinks(sessions, onOpen);
  // Independent prose controls can be pressed in the same tick. A provider that
  // is starting its turn must accept the first message before it receives the next.
  const reply = useMemo(() => {
    let last = Promise.resolve();
    return (text: string) => {
      const deliver = () => send(text, []);
      last = last.then(deliver, deliver);
      return last;
    };
  }, [send]);
  const panels = usePanelWidths();
  const columns = { '--rail-w': `${panels.widths.rail}px`, '--preview-w': `${panels.widths.preview}px` } as CSSProperties;
  const session = agent ? (agent.session?.id === sessionId ? agent.session : null) : sessions.find((s) => s.id === sessionId) ?? (initialSession?.id === sessionId ? initialSession : null);
  // The tool call the owner picked, in the thread or in Live work. Until then (and after "Follow
  // newest") Live work follows the turn's newest call; the thread marks only a picked one.
  const picked = preview?.selection;
  const follow = picked?.session !== sessionId;
  const selectedTool = follow ? null : picked.id;
  const [moveNote, setMoveNote] = useState<string | null>(null);
  useEffect(() => { setMoveNote(null); }, [sessionId]);
  // Aborted just now: a short-lived Undo in its place.
  const [aborted, setAborted] = useState<string | null>(null);
  useEffect(() => { setAborted(null); }, [sessionId]);
  useEffect(() => {
    if (aborted === null) return;
    const t = setTimeout(() => setAborted(null), 8000);
    return () => clearTimeout(t);
  }, [aborted]);
  const pick = (id: string) => preview?.onSelect({ session: sessionId, id });

  const provider = state?.provider ?? session?.provider ?? 'claude';
  const busyThere = busyElsewhere(session);
  const blocks = state ? chatBlocks(state, state.apiKeyAuth || provider === 'acp' ? null : banners[provider], busyThere) : null;
  const acp = state?.acp ?? session?.acp;
  const activeSteps = state?.plan?.filter(step => step.status === 'inProgress');
  const activeStep = activeSteps?.length === 1 ? activeSteps[0] : undefined;
  const currentStep = activeStep ? {id: sessionId, title: activeStep.step} : undefined;
  const providerName = provider === 'acp' ? acp?.name ?? 'ACP agent' : PROVIDER_NAME[provider];
  if (blocks && agent?.backends?.archived) blocks.blocked = 'Earlier conversation · choose a backend to send a new message.';
  const alongside = blocks !== null && blocks.readOnly && blocks.blocked === null && provider === 'claude';
  const queuesInCodex = provider === 'codex' && blocks?.readOnly === true;
  const owner = state?.owner ?? session?.owner ?? 'nobody';
  const title = agent?.backends?.selected && !agent.backends.archived && !agent.request ? agent.backends.selectedName ?? agent.backends.label(agent.backends.selected) : agent ? threadTitle(session?.name || agent.threads.find((t) => t.id === sessionId)?.name || state?.title || session?.lastPrompt) : state && state.title.trim() !== '' ? state.title : session ? titleOf(session) : 'Untitled session';
  const model = headerModel(state, session);
  const folder = session ? (session.folder === '' ? 'No folder' : session.folder) : state?.cwd ?? '';
  // A project orchestrator is named for its project ("agent-canvas orchestrator"), whatever title it was started with.
  const orchestratorOf = projectOrchestrator && !agent
    ? orchestratorTitle(layout.zones.find(z => z.id === layout.assignments[sessionId])?.name || (project?.folder ?? folder).split('/').filter(Boolean).at(-1) || folder)
    : null;
  const pending = state?.items.some((i) => i.kind === 'approval' && i.status === 'pending') ?? false;
  // The turn was cut off (a limit, an error, its process ending) and nothing has resumed it yet:
  // a card's chat and the canvas agent's alike.
  const interruption = session && isInterrupted(session) ? session.interruption ?? null : null;
  const [review, setReview] = useState<string | null>(null);
  const waitForAnswer = review === sessionId || !!((state && hasPendingAsk(state)) || (session && holdsTurn(session)));
  const turning = !interruption && state?.turn === 'running';
  const canMove = session?.owner === 'nobody';
  const host = session?.host ?? null;
  const show = owner === 'elsewhere' ? showLabel(host) : null;
  const emptyNote = session?.need === 'terminal' ? (
    <>
      <p>{terminalNote(host)}</p>
      {show !== null && <ShowInButton sessionId={sessionId} label={show} />}
    </>
  ) : undefined;

  const moveHere = () => {
    setMoveNote(null);
    chat.moveHere().then((ok) => { if (!ok) setMoveNote(host?.app ? `Still open in ${host.app}` : 'Still open in the other app'); },
      (err: unknown) => setMoveNote(err instanceof Error ? err.message : String(err)));
  };

  const full = mode === 'full' && !agent;
  const items = state?.items ?? NO_ITEMS;
  const { suggestion, previewedWidgets } = useComposerSuggestion(items, turning, !!interruption, pending || session?.need === 'permission', state?.nextPrompt);
  const resting = !turning && session?.state !== 'working' && session?.state !== 'unknown' && (!!interruption || !session?.stopped);
  // Questions waiting on the owner: a panel on top of the composer, one at a time (QuestionComposer.tsx).
  // They arrive folded while the owner is typing a message, so the draft is never interrupted.
  const prose = blocks !== null && blocks.blocked === null && !interruption && !pending;
  const questions = useQuestionFlow(sessionId, items, resting, prose, () => {
    const { text, images, files } = (projectEditor ?? composerDraft(sessionId)).read().draft;
    return text.trim() !== '' || images.length > 0 || files.length > 0;
  });
  const { flow, open: asking } = questions;
  const answerFlow = useCallback(async (answers: Record<string, string>) => {
    if (!flow) return;
    if (flow.request) await chat.answerQuestion(flow.request.id, answers);
    else await reply(proseReply(flow, answers));
  }, [flow, chat.answerQuestion, reply]);
  const { calls, localUrl } = usePreviewActivity(sessionId, items);
  const active = session?.state === 'working' || turning;
  const portraitState = draft ? 'idle' : session?.state === 'needs_you' ? (session.need === 'reply' ? 'done' : 'needs_you') : active ? 'working' : 'idle';
  const otherPreview = !!preview?.pinned && preview.pinned !== sessionId;
  // Collapsed until the owner opens it with the header's toggle (or ⇧⌘P).
  const dockOpen = !agent && !otherPreview && (preview?.pinned === sessionId || preview?.chosen === true);
  const browserPresence = useBrowserPresence(sessionId);
  const agentBrowser = browserPresence !== 'none';
  // Something to show: a page, a capture, the agent's own browser, or work in this turn.
  const hasPreview = active || !!localUrl || !!state?.browserCapture || calls.length > 0 || agentBrowser;
  const toggle = !full && !agent && preview ? preview.onToggle : null;
  const latestToggle = useRef({ toggle, dockOpen, hasPreview });
  latestToggle.current = { toggle, dockOpen, hasPreview };
  useEffect(() => {
    if (closing || !toggle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isPreviewShortcut(e) || (e.target instanceof Element && e.target.closest('dialog'))) return;
      e.preventDefault();
      const now = latestToggle.current;
      if (now.toggle && (now.dockOpen || now.hasPreview)) now.toggle(!now.dockOpen);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closing, toggle === null]);
  const connection = parseBackendKey(agent?.backends?.selected)?.connection ?? (state?.provider === 'codex' ? 'codex-api' : state?.apiKeyAuth ? 'claude-api' : 'claude-login');
  const metaParts = agent ? <MetaLine parts={agentMeta(agent.info, connection)} /> : draft ? <MetaLine parts={[folder, draft.label, backendName(draft), 'New conversation']} /> : (
    <>
      <MetaLine parts={[folder, providerName, model, owner === 'elsewhere' ? hostMeta(host) : OWNER_WORD[owner]].filter((m): m is string => m !== null && m !== '')} />
      {session?.ownerNote && <span className="quiet"><span className="sep">·</span>{session.ownerNote}</span>}
      {provider === 'claude' && owner === 'here' && <span className="quiet"><span className="sep">·</span>{PLUGIN_NOTE}</span>}
    </>
  );

  // The agent's ⤢ widens its panel as far as the window lets it, and narrows it back.
  const callApi = useCallApi();
  const call = useCallState();
  const widest = typeof window === 'undefined' ? 0 : maxPanelWidth(window.innerWidth);
  const wide = panelWidth !== null && panelWidth >= widest - 2;
  const widen = { label: wide ? 'Narrow the panel' : 'Widen the panel', pressed: wide, collapse: wide, run: () => onPanelResize(wide ? null : widest, true) };

  // Switch subscription: a project's orchestrator (not another model's conversation, not one it
  // moved on from) goes on on another login; the canvas agent through its backend menu.
  const [switchError, setSwitchError] = useState<{ id: string; text: string } | null>(null);
  const movable = !!project && primaryOrchestrator(project);
  const moveProject = async (c: BackendChoice, resume: boolean) => {
    setSwitchError(null);
    try {
      const id = await agentBridge.switchTo(sessionId, c.key, resume);
      const trigger = switchButton.current;
      if (trigger?.isConnected && id !== sessionId) onOpen(id, trigger, false);
    } catch (err) { setSwitchError({ id: sessionId, text: err instanceof Error ? err.message : String(err) }); }
  };
  const moveTo = agent?.backends?.conversation === sessionId && !agent.backends.archived
    ? (c: BackendChoice, resume: boolean) => agent.backends!.pick(c, resume)
    : movable ? (c: BackendChoice, resume: boolean) => void moveProject(c, resume) : undefined;
  // A conversation the orchestrator moved on from says so, and where it went.
  const current = agent?.backends?.conversation;
  const wentOn = (project?.continuedIn || (agent && current && current !== sessionId)) ? switches?.find(w => w.from === sessionId) : undefined;
  const movingFrom = agent?.backends?.selected ?? (project && backendKey({ connection: project.connection, agent: project.agent }));
  const switcher = project && <SwitchOrchestrator key={sessionId} origin={sessionId} drafting={draft} triggerRef={switchButton} onOpen={onOpen}
    onDraft={choice => setDrafting(choice && { from: sessionId, choice })}
    move={movable && movingFrom ? { current: movingFrom, accounts, now, pick: c => void moveProject(c, false) } : undefined} />;
  const opened = (id: string) => {
    setDrafting(undefined);
    const trigger = switchButton.current;
    if (trigger?.isConnected) onOpen(id, trigger, false);
  };
  // Children keep their places in both layouts (the rail and the preview leave holes), so React
  // keeps the conversation and its composer when the layout changes.
  return (
    <MediaSession.Provider value={sessionId}><div data-note-target={!closing && !draft && !agent?.backends?.archived && (agent || projectOrchestrator) ? sessionId : undefined} className={`chat-screen ${full ? 'is-full' : 'is-panel side-panel is-right'}${agent ? ' is-agent' : ''}${closing ? ' is-closing' : ''}`} style={full ? columns : undefined} aria-label={full ? undefined : 'Chat panel'} role={full ? undefined : 'complementary'} inert={closing} aria-hidden={closing || undefined}>
      {full ? (
        <header className="cs-bar">
          <button type="button" className="cs-back" aria-label="Back to canvas" onClick={onBack}>
            <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>
            Canvas
          </button>
          <div className="cs-heading">{projectOrchestrator && <Creature provider="orchestrator" state={portraitState} size={24} />}<div className="cs-heading-col">
            <h1 ref={heading} tabIndex={-1} title={orchestratorOf ?? title}>{orchestratorOf ?? title}</h1>
            <div className="cs-meta">{metaParts}</div>
          </div></div>
          <div className="cs-account">
            {switcher}
            {session && !draft && <HeaderActions session={session} />}
            <Avatar accounts={accounts} onOpen={onProfile} />
            <button type="button" className="cs-icon" aria-label="Exit full screen" title="Exit full screen" onClick={() => onMode('panel')}>
              <CollapseIcon />
            </button>
          </div>
        </header>
      ) : (
        <PanelHeader
          key={sessionId}
          heading={heading}
          title={orchestratorOf ?? title}
          location={agent || orchestratorOf ? undefined : folder}
          mark={projectOrchestrator ? <Creature provider="orchestrator" state={portraitState} size={24} /> : !agent && session ? <Creature {...creatureOf(session)} state={portraitState} size={24} /> : undefined}
          titleMenu={agent ? {
            label: agent.backends ? 'Choose canvas backend' : 'Threads',
            mark: agent.backends?.selected && <ProviderDot provider={providerOf(parseBackendKey(agent.backends.selected)?.connection ?? 'claude-login')} />,
            content: agent.backends ? <BackendPicker menu={agent.backends} requests={agent.requests} onRequest={agent.onRequest} /> : <AgentThreads onRequest={agent.onRequest} requests={agent.requests} threads={agent.threads} current={sessionId} connection={agentMeta(agent.info, connection)} now={now}
              onPick={agent.onPickThread} onNew={agent.onNewConversation} />,
          } : undefined}
          more={!agent ? (
            <>
              <p className="cs-menu-foot cs-meta">{metaParts}</p>
              {session && !draft && <HeaderActions session={session} menu />}
            </>
          ) : undefined}
          tools={<>{switcher}{toggle && !draft && <PreviewToggle open={dockOpen} available={hasPreview} driving={browserPresence === 'driving'} onToggle={toggle} />}</>}
          onNew={agent && !agent.backends ? { label: 'New thread', run: agent.onNewConversation, testId: 'agent-new' } : undefined}
          expand={agent ? widen : { label: 'Full screen', run: () => onMode('full') }}
          onMinimise={agent ? onBack : undefined}
          onClose={agent && call.on ? () => { callApi?.hangUp(null); onBack(); } : onBack}
          closeLabel={agent && call.on ? 'End the call and close' : undefined}
        />
      )}

      {full && <Rail waits={waits} pins={pins} projectIds={projectIds} sessions={sessions} layout={layout} currentId={sessionId} now={now} onOpen={onOpen} onNewSession={onNewSession} />}

      {full && <ResizeHandle panel="rail" width={panels.widths.rail} onResize={panels.set} />}

      {/* Keyed by the chat: another chat in the same panel is a new conversation swapping in
          (motion.css), while panel ↔ full screen keeps this one, its thread and its draft. */}
      <section className="desk" key={draft ? `desk-draft-${JSON.stringify([draft.connection, draft.agent, draft.model, draft.effort])}` : `desk-${sessionId}`} aria-label="Chat">
        {draft && project ? (
          <DraftConversation choice={draft} folder={project.folder} opened={opened} />
        ) : chat.error !== null ? (
          <p className="desk-note" role="alert">Could not open this chat: {chat.error}</p>
        ) : state === null || blocks === null ? (
          <p className="desk-note" role="status">Opening…</p>
        ) : (
          <>
            <ChatArtifacts enabled={!agent && !!session} items={state.items} cwd={state.cwd} sessionId={sessionId} sessionName={providerName} look={!!session && attentionOf(session) === 'look'} onLooked={() => { markSeen([sessionId]).catch(() => {}); }}>
            <SessionLinksContext.Provider value={sessionLinks}><Thread
              approvalOrigin={{ id: sessionId, chat: title, workspace: state.cwd,
                task: approvalTask ?? currentStep }}
              request={agent?.request}
              key={`thread-${sessionId}`}
              sessionId={sessionId}
              provider={provider}
              acp={acp}
              projectOrchestrator={projectOrchestrator}
              creatureState={session?.state ?? 'idle'}
              items={state.items}
              hasOlder={state.hasOlder}
              now={now}
              resting={resting}
              ownerChecked={session?.ownerChecked && reviews?.some(s => s.review && matchesReview(s.review, state.items))}
              working={turning || session?.state === 'working'}
              pickedTool={follow ? null : selectedTool}
              onSelectTool={pick}
              onLoadOlder={chat.loadOlder}
              onAnswerApproval={chat.answerApproval}
              previewedWidgets={previewedWidgets}
              asking={!!asking && !asking.request} activeQuestion={questions.active}
              emptyNote={emptyNote}
              interruption={interruption}
              look={session?.look?.length ? { pending: attentionOf(session) === 'look', items: session.look } : null}
              onLook={() => { if (session && attentionOf(session) === 'look') markSeen([session.id]).catch(() => {}); }}
              sessionTitle={sessionLinks.title}
              onOpenSession={sessionLinks.open}
              planEntry={checklist.history}
              footer={<>
              {resting && reviews && !interruption && !asking && <WorkerReviews steps={reviews} items={state.items} />}
              {projectOrchestrator && !agent && <AccessReview key={sessionId} origin={sessionId} onPending={setReview} />}
              {interruption && session?.takeover?.source !== sessionId ? (
                <InterruptionBanner
                  key={interruption.at}
                  interruption={interruption}
                  now={now}
                  blocked={blocks.blocked}
                  onContinue={async () => {
                    await chat.send(continuePrompt(interruption), [], undefined, { continueAt: interruption.at });
                  }}
                  onAbort={async () => {
                    await dismissInterruption(sessionId);
                    setAborted(sessionId);
                  }}
                  alternative={interruption.kind === 'limit' && moveTo && owner !== 'elsewhere'
                    ? <SwitchSubscriptionButton className="t-btn outline" current={movingFrom} accounts={accounts} now={now} onPick={c => moveTo(c, true)} />
                    : undefined}
                />
              ) : aborted === sessionId ? (
                <div className="cs-banner is-dismissed" role="status">
                  <span>Interruption dismissed. Nothing was sent.</span>
                  <button type="button" className="t-btn outline" onClick={() => {
                    setAborted(null);
                    dismissInterruption(sessionId, true).catch(() => {});
                  }}>Undo</button>
                </div>
              ) : !turning && session?.stopped && session.state === 'idle' ? (
                <InterruptionBanner now={now} blocked={blocks.blocked}
                  onContinue={() => chat.send('Continue where you left off.', [])} />
              ) : null}
              {wentOn && <div className="cs-banner is-dismissed" role="status"><span>{project ? 'This orchestrator' : 'The canvas agent'} went on with {wentOn.toName} from here.</span>
                {project?.continuedIn && <button type="button" className="t-btn outline" onClick={e => onOpen(project.continuedIn!, e.currentTarget, false)}>Open</button>}</div>}
              {switchError?.id === sessionId && <div className="cs-banner is-dismissed" role="alert"><span>{switchError.text}</span>
                <button type="button" className="t-btn outline" onClick={() => setSwitchError(null)}>Dismiss</button></div>}
              {session && (session.takeover || (interruption && session.canTakeover && !agent && !projectOrchestrator &&
                owner !== 'elsewhere' && !state.items.some(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending'))) &&
                <WorkerRecovery key={`${sessionId}:${interruption?.at ?? session.takeover?.at}`} session={session} links={sessionLinks}
                  unavailable={banners.codex?.blocking ? banners.codex.text : undefined} />}
              </>}
            /></SessionLinksContext.Provider>
            {alongside && (
              <div className="cs-banner is-alongside" role="status"><span>{alongsideText(host)}</span></div>
            )}
            {blocks.readOnly && !alongside && (
              <div className="cs-banner is-readonly" role="status">
                <span>{queuesInCodex ? 'Open in another app. Send here to queue a message in Codex.' : readOnlyText(host)}{session?.ownerNote ? ` · ${session.ownerNote}` : ''}</span>
                {moveNote !== null && <span className="note">{moveNote}</span>}
                <button type="button" className="t-btn outline" disabled={!canMove} onClick={moveHere}
                  title={canMove ? undefined : moveHereTip(host)}>Move here</button>
              </div>
            )}
            {blocks.provider !== null && (
              <div className="cs-banner is-provider" role="alert">
                <span>{blocks.provider}</span>
                {agent && <button type="button" className="t-btn outline" onClick={onProfile}>Log in</button>}
              </div>
            )}
            {blocks.warning !== null && <div className="cs-banner is-warning" role="status"><span>{blocks.warning}</span></div>}
            {checklist.pinned}
            {queued && queued.length > 0 && <QueuedMessages runs={queued} session={sessionId}
              canSteer={turning && !waitForAnswer && !blocks.readOnly && !blocks.blocked && supportsSteering(provider, state)}
              blocked={blocks.blocked !== null || blocks.readOnly} />}
            <Composer
              key={sessionId}
              attachment={asking && <QuestionComposer key={asking.key} flow={asking} editor={questions.editor} onAnswer={answerFlow}
                autoFocus={!focusHeading} folded={questions.folded} onFold={questions.fold} onUnfold={questions.unfold} />}
              draftId={sessionId} editor={projectEditor}
              suggestion={suggestion}
              provider={provider}
              acpAgent={acp?.id} apiKeyAuth={state.apiKeyAuth}
              name={projectOrchestrator ? 'the project orchestrator' : agent ? 'the canvas agent' : acp?.name}
              predictive={agent !== undefined && agent !== null && !projectOrchestrator}
              models={state.models}
              effort={state.effort}
              model={state.model}
              modes={state.modes}
              mode={state.mode}
              turnProfile={state.turnProfile}
              running={turning && !blocks.readOnly}
              queueInCodex={queuesInCodex}
              waitForAnswer={waitForAnswer}
              acpSteering={state.acpSteering}
              steeringUnavailable={state.steeringUnavailable}
              blocked={blocks.blocked}
              offHint={blocks.readOnly && !alongside && !queuesInCodex ? readOnlyPlaceholder(host) : undefined}
              autoFocus={!pending && !focusHeading && !interruption && !(asking && !questions.folded)}
              fixedModel={projectModel ? { model: projectModel, effort: projectEffort } : undefined}
              onSend={chat.send}
              onStop={chat.interrupt}
              onModel={chat.setModel}
              onMode={chat.setMode}
              safety={state.safety}
              ownMode={state.ownMode}
              modeNext={state.modeNext}
              onSafety={chat.setSafety}
              fill={fill}
              mic={agent && !projectOrchestrator ? <MicButton /> : undefined}
              placeholder={agent && !projectOrchestrator ? AGENT_PLACEHOLDER : undefined}
              waiting={session?.state === 'needs_you' && session.need !== 'reply'}
              worker={project && projectEditor ? <WorkerPicker editor={projectEditor} origin={sessionId}
                disabled={!!blocks.blocked || !!blocks.readOnly || turning || pending} /> : undefined}
            />
            </ChatArtifacts>
          </>
        )}
        {agent && !projectOrchestrator && <CallLayer onClose={onBack} />}
      </section>

      {full && <ResizeHandle panel="preview" width={panels.widths.preview} onResize={panels.set} />}

      {(full || dockOpen) && <div className="preview-slot" ref={preview?.slot} />}
      {!full && <PanelEdge width={panelWidth} onResize={onPanelResize} />}
    </div></MediaSession.Provider>
  );
}
