import { markSubmission } from '../shared/operations.ts';
import { OperationActivity } from '../server/agent/operationActivity.ts';
// The app: one window showing the canvas, the Dock badge, open-at-login, the chat engines, and the
// IPC handlers behind window.canvas. `electron dist-electron/main.js [--demo | --demo=large]`.
import { CodexTurnLedger } from '../server/engines/codex/turnLedger.ts';
import { AccessRequests } from './accessRequests.ts';
import { applySafety, sessionCommands } from './sessionCommands.ts';
import { markBrief, type BriefFrom } from '../shared/brief.ts';
import { attachedNoteId, dispatchedNote, readSharedSource, withNote } from '../shared/noteHandoff.ts';
import { projectAssetSearch } from '../server/agent/projectAssets.ts';
import { AgentRequests } from './agentRequests.ts';
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, net, Notification, powerMonitor, protocol, session, shell, utilityProcess, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSource, type RunningSource } from '../server/main.ts';
import { GlobeChats } from '../server/agent/globeChats.ts';
import { continuePrompt, isInterrupted } from '../shared/interruption.ts';
import { AGENT_CONNECTIONS, connections, providerOf, usesAgentKey, subscriptionReady, isAgentConnection, agentDirectory, isAgentDirectory, backendKey, parseBackendKey, profileDirectory, sameBackend, type AgentConnection, type OrchestratorBackend } from '../shared/agentConnection.ts';
import { copyClaudeSession, copyCodexThread } from '../server/agent/transplant.ts';
import { switchBrief } from '../server/agent/switchBrief.ts';
import { deleteAgentKey, hasAgentKey, keyLookup, readAgentKey, saveAgentKey } from './agentKeys.ts';
import { agentExtras, agentFolder, canvasAgentProfile } from '../server/agent/agent.ts';
import { findFolders } from '../server/agent/folders.ts';
import { projectFolders } from '../server/agent/projectFolders.ts';
import { historicalOrchestrator, primaryOrchestrator, requestedWorker } from '../shared/projectConversations.ts';
import { projectChoices } from '../server/agent/projectChoices.ts';
import { relayDirectory } from '../server/agent/background.ts';
import { ProjectRelay } from '../server/agent/projectRelay.ts';
import { ProjectHandoffs, projectProfile, type ProjectActions, type ProjectProfile } from '../server/agent/project.ts';
import { AttachmentStore, workerMessage, orchestratorMessage, attachmentInstructions, type Attachment } from '../server/agent/taskAttachments.ts';
import type { CanvasApi, TaskRequest } from '../server/agent/tools.ts';
import { DEMO_AGENT_CWD, demoEngine, demoFolderKind, type DemoTurnPhase, type DemoVariant } from '../server/demo.ts';
import { claudeResolver, type ResolveClaude } from '../server/engines/claude/runtime.ts';
import { ClaudeEngine } from '../server/engines/claude/engine.ts';
import { CodexEngine } from '../server/engines/codex/engine.ts';
import type { ChatEngine, Engine, TaskUpdate } from '../server/engines/engine.ts';
import { AcpEngine, ConversationLive } from '../server/engines/acp/engine.ts';
import { AcpRecords } from '../server/engines/acp/records.ts';
import { assignUpdateReview, reviewPrompt } from './updateReview.ts';
import { reviewFiles } from '../shared/updateReview.ts';
import { nativeRuntimes } from './runtimes.ts';
import { findProgram } from '../server/engines/acp/which.ts';
import { ACP_PREFIX, ACP_PRESETS, acpCardId, adapterLogin, isAcpCardId, showsInNewSession, type AcpAgentConfig, type AcpAgentView } from '../shared/acp.ts';
import { signedOut as loginSignedOut, type AccountsView, type ProviderAccount } from '../shared/account.ts';
import { backendChoices, connectionBlock, type ProfileBackend } from '../server/agent/projectChoices.ts';
import { SessionsFile } from '../server/sessionsFile.ts';
import { SettingsFile } from '../server/settingsFile.ts';
import { activeRules } from '../shared/communicationRules.ts';
import { workerProfiles } from './workerProfiles.ts';
import { modelOptions, withSavedEffort } from './modelOptions.ts';
import { modelLabel } from '../shared/modelLabel.ts';
import { chooseProfile, profileId } from '../shared/modelPolicy.ts';
import type { AppSettings, NewSessionRequest } from '../shared/bridge.ts';
import type { ChatUpdate, ImageRef, Provider, SessionProvider } from '../shared/chat.ts';
import { levelOf, type SafetyLevel } from '../shared/safety.ts';
import { actorOfRun, SafetyDesk } from '../server/safety/desk.ts';
import type { LookItem, SessionView, Snapshot } from '../shared/types.ts';
import { claudeSignOut } from './claudeSignOut.ts';
import { canvasToolsStdio } from '../server/agent/toolsMcp.ts';
import { codexSignOut, connectSubscription, forgetAppProfile, profileName } from './subscriptions.ts';
import { gatherAccounts, interactiveAccounts, verifyStartLogin, type AccountProfiles } from './accounts.ts';
import { createProjectGit } from './projectGit.ts';
import { ProjectRuns } from './projectRuns.ts';
import { Terminals } from '../server/engines/acp/terminals.ts';
import { createMindBoards } from './mindBoards.ts';
import { placement as placementSchema } from '../shared/mindBoards.ts';
import { mindBoardSources } from './mindBoardSources.ts';
import { mediaTypes } from '../shared/chatMedia.ts';
import { canvasRoots, createProjectFiles } from './files.ts';
import { ZoneNames } from './zoneNames.ts';
import { showMediaMenu } from './mediaMenu.ts';
import { keepTitleBarWhileShared } from './sharingBadge.ts';
import { chatFile } from './chatFiles.ts';
import { serveChatMedia } from './chatMedia.ts';
import { createBoardImages, fetchDroppedImage, watchBoardFiles, type BoardImages } from './boardImages.ts';
import { createNoteImages, type NoteImages } from './noteImages.ts';
import { existsSync as fileExists, watchFile, unwatchFile } from 'node:fs';
import { ChatHub, chatRouter } from './chats.ts';
import { StartRequests } from './startRequests.ts';
import { checkStart, folderKind } from './newSession.ts';
import { type InvokeHandlers, CHANNELS, CHAT_MEDIA_MENU, WINDOW_FULLSCREEN_CHANGED, WINDOW_ZOOM_CHANGED, chatChannel, validate } from './ipc.ts';
import { childEnv, dataPaths, demoProfile, devPageUrl, findCodex, installedCodexPaths, loginShellFacts, resolveAppFile, type ShellFacts } from './paths.ts';
import { checkPreviewUrl, PreviewController, previewPartition } from './preview.ts';
import { runGuestSurface } from './runGuestSurface.ts';
import { previewSurfaces, restrictPreviewGuests } from './previewSurface.ts';
import { SignInWatch } from './signIn.ts';
import { startDockIcon, type DockIcon } from './dockIcon.ts';
import { dockTone } from './dockAnimator.ts';
import { QuitFlow, type BusySession } from './quit.ts';
import { showHost } from './showHost.ts';
import { appBundleId, notificationState, readNotificationPrefs, settingsPane } from './permissions.ts';
import { parsePermissionsView, type PermissionsView } from '../shared/permissions.ts';
import { processTable } from '../server/engines/host.ts';
import { busyElsewhere, isBlockingBanner } from '../shared/banners.ts';
import { awaitingAccess } from '../shared/accessRequest.ts';
import { chatMessages, composerMessage } from './chatMessages.ts';
import { matchesReview } from '../shared/planReview.ts';
import { OwnerChecks } from '../server/plans/ownerChecks.ts';
import { hasPendingAsk, supportsSteering } from '../shared/chat.ts';
import { isProjectRequest, RunStore } from '../server/runs/store.ts';
import { followStartedRuns, PlanStore } from '../server/plans/store.ts';
import type { BoardPlan } from '../shared/plans.ts';
import { restoreDispatchLinks } from '../server/plans/dispatchHistory.ts';
import { restorePlanResults } from '../server/plans/legacyQueue.ts';
import { ChatNotes, verificationNotice } from '../server/chatNotes.ts';
import type { ChatControlDeps } from '../server/agent/chatControl.ts';
import { ThreadStore } from '../server/threads/store.ts';
import { ThreadScanner } from '../server/threads/scan.ts';
import { createJudge } from '../server/threads/judge.ts';
import { demoThreads } from '../server/threads/demo.ts';
import { bundledExecutable, realSdk, unpackedPath } from '../server/engines/claude/sdk.ts';
import { RunScheduler, NotYet } from '../server/runs/scheduler.ts';
import { WorkerTakeovers } from './workerTakeover.ts';
import { LimitResets, resetNotice } from '../server/limitResets.ts';
import type { RunsApi } from '../server/runs/api.ts';
import type { PlansApi } from '../server/plans/tools.ts';
import { isPlanId, planId, runOfPlan, type RunTarget } from '../shared/runs.ts';
import { checkUpstreams } from '../server/agent/linkTools.ts';
import { submissionKey, WorkerResults } from '../server/agent/workerResults.ts';
import { ProcessReports } from '../server/agent/processReports.ts';
import { UsageStore } from '../server/usage/store.ts';
import { demoUsageSummary } from '../server/usage/demo.ts';
import type { UsagePeriod, UsageSummary } from '../shared/usage.ts';
import { runningArchive } from './runningArchive.ts';
import { appRoots, checkoutRelease, parseRun, sourceStamp, uncommittedInputs, updateNotes, UpdateWatch, type UpdateLaunch, type UpdateRun } from './appUpdate.ts';
import { inRoots, type UpdateNotes } from '../shared/appUpdate.ts';
import { CANVAS_TOOLS } from '../server/agent/tools.ts';
import { createDirector } from '../server/voice/director.ts';
import { askMic, createVoiceMain, micState } from './voice/voiceMain.ts';
import { createNeural } from './voice/neural/neuralMain.ts';
import { VOICE_CHANNELS } from './voice/voiceIpc.ts';
import { lookCount, needsCount } from '../shared/attention.ts';
import { createAguiMain } from './agui.ts';
import { UI_TOOLS } from '../server/agui/uiTools.ts';
import { createArtifactsMain } from './artifacts.ts';
import { createBrowserMain } from './browser.ts';
import { createDesignMain } from './design.ts';
import { combineOffers } from '../server/browser/offer.ts';
import { artifactsRoot } from '../server/artifacts/store.ts';
import { createKnowledgeMain, type KnowledgeMain } from './knowledge.ts';
import { activeWorkflowAttempt, createWorkflowsMain, type WorkflowsMain } from './workflows.ts';
import { withKnowledge } from '../server/knowledge/hook.ts';
import { ScheduleStore } from '../server/schedule/store.ts';
import { wireSchedules } from './schedules.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(here, '../web/dist');
const PRELOAD = path.join(here, 'preload.cjs');
/** The packaged page is served from its own scheme, so 'self' in the CSP means exactly its files. */
const SCHEME = 'app';
const APP_ORIGIN = `${SCHEME}://canvas`;
/** Set by `npm run dev`: the page comes from Vite instead, with hot reload (loopback only, never
    in a packaged app). */
const DEV_URL = devPageUrl(process.env.VITE_DEV_URL, app.isPackaged);
const PAGE_ORIGIN = DEV_URL === null ? APP_ORIGIN : `${new URL(DEV_URL).protocol}//${new URL(DEV_URL).host}`;

const CSP_BASE = [
  "default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: canvas-media: https:", "media-src 'self' data: canvas-media: https:", "font-src 'self' data:",
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
];
const CSP = [...CSP_BASE, "script-src 'self'", "connect-src 'self'"].join('; ');
/** Dev only: Vite's React preamble is an inline script, and hot reload talks over a websocket. */
const devCsp = (origin: string) =>
  [...CSP_BASE, "script-src 'self' 'unsafe-inline'", `connect-src 'self' ${origin.replace(/^http/, 'ws')}`].join('; ');

const argv = process.argv.slice(1);
const demo: DemoVariant | null = argv.includes('--demo=large') ? 'large' : argv.includes('--demo') ? 'mockup' : null;
// Test-only: AGENT_CANVAS_HIDDEN=1 (set by the e2e runs) keeps every window hidden and out of
// the Dock, so a test run never shows a window, takes focus or bounces the Dock. The page still
// paints and runs at full speed, so screenshots and timers work.
const hidden = process.env.AGENT_CANVAS_HIDDEN === '1';
/** Test-only: AGENT_CANVAS_DEMO_TURNS=1 makes the demo's cards follow their scripted turns (working,
    waiting on the approval, finished), so the links e2e test can see a card finish. */
const demoTurns = demo !== null && process.env.AGENT_CANVAS_DEMO_TURNS === '1';
if (hidden) app.dock?.hide();
/** Shows the window, unless this is a hidden test run. */
const reveal = (w: BrowserWindow | null | undefined): void => { if (!hidden) w?.show(); };
// The demo keeps its page state (localStorage, Chromium's caches) in a throwaway profile, never
// the real app's; it is set before ready and removed on the way out. app.exit() skips will-quit
// and Node's exit event, so every exit goes through exitApp.
let removeDemoProfile = (): void => {};
if (demo !== null) {
  const profile = demoProfile();
  app.setPath('userData', profile.dir);
  app.setPath('sessionData', profile.dir);
  removeDemoProfile = profile.remove;
  app.on('will-quit', () => profile.remove());
  process.on('exit', () => profile.remove());
  // A killed test worker cannot run its teardown. A hidden demo keeps painting even
  // without a window, so release its renderer and throwaway profile when orphaned.
  if (hidden) {
    setInterval(() => { if (process.ppid === 1) exitApp(0); }, 5_000).unref();
  }
}
function exitApp(code: number): void {
  try { removeDemoProfile(); } catch { /* best effort: it is under the temp folder */ }
  app.exit(code);
}
/** The local address the demo's test run prints, for the Browser tab: AGENT_CANVAS_DEMO_URL when
    it is one that may open by itself (the e2e test serves a page there), else the demo's own. */
function demoPreviewUrl(): string | undefined {
  try {
    return checkPreviewUrl(process.env.AGENT_CANVAS_DEMO_URL ?? '', false);
  } catch {
    return undefined;
  }
}

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'canvas-media', privileges: { standard: true, secure: true, stream: true } }]);
app.setName('Agent canvas');

const CODEX_PREFIX = 'codex:';

let win: BrowserWindow | null = null;
let running: RunningSource | null = null;
/** The built-in providers' engines and the one for the ACP agents in Settings. */
type Engines = Record<Provider, Engine> & { acp: AcpEngine };
let engines: Engines | null = null;
/** The owner's settings, once loaded (the ACP engine reads its agents from them). */
let settingsFile: SettingsFile | null = null;
/** Where the ACP agents' commands are looked for: the login shell's PATH. */
let acpPath = process.env.PATH ?? '';
let projectRuns: ProjectRuns | undefined;
const runPreviews = new Map<string, PreviewController>();
function detachProjectRuns() {
  projectRuns?.detachAll();
  for (const view of runPreviews.values()) void view.clear();
  runPreviews.clear();
}
let preview: PreviewController | null = null;
/** The turning planet in the Dock (dockIcon.ts); none in a hidden test run, which has no Dock. */
let dockIcon: DockIcon | null = null;
let boardImages: BoardImages | null = null;
/** Notes' pictures (noteImages.ts): set up with the board images. */
let noteImages: NoteImages | null = null;
/** The clipboard's first image (a screenshot, a copied picture), or null when it holds none. */
async function clipboardImage(): Promise<Blob | null> {
  for (const item of await clipboard.read()) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (type) return (await item.getType(type)) as Blob;
  }
  return null;
}
/** Account → Local activity history and get_usage_summary: the live store over the transcripts, or the demo's. Set in start(). */
let usage: { summary(period: UsagePeriod): Promise<UsageSummary> } | null = null;
/** Each project's knowledge base (electron/knowledge.ts), set at start. */
let knowledge: KnowledgeMain | null = null;
/** Reusable workflows (electron/workflows.ts), set at start once the run queue is loaded. */
let workflowsMain: WorkflowsMain | null = null;
let scheduler: RunScheduler | null = null;
/** Scheduled messages and routines (electron/schedules.ts): the store is loaded in start(), the clock wired in registerIpc. */
let scheduleStore: ScheduleStore | null = null;
let schedules: ReturnType<typeof wireSchedules> | null = null;
let mindBoards: ReturnType<typeof createMindBoards> | null = null;
/** Where the page asks new board media to go; anything else is refused. */
const placement = (at: unknown) => at === undefined || at === null ? undefined : placementSchema.parse(at);
const zoneNames = new ZoneNames();
let readSnapshot: (() => Snapshot) | null = null;
/** Open threads (server/threads): the questions left in chats the owner moved on from, and the scan that finds them. */
let threads: ThreadStore | null = null;
/** Each agent's board plan (server/plans, docs/plans.md). */
let plans: PlanStore | null = null;
let threadScanner: ThreadScanner | null = null;
let quitting = false;
/** Demo mode's "Open at login": kept in memory, so the real login item is never touched. */
let demoOpenAtLogin = false;

/** Serves web/dist; nothing outside it. */
async function serveApp(request: Request): Promise<Response> {
  const file = resolveAppFile(WEB_ROOT, request.url);
  if (file === null) return new Response('Not found', { status: 404 });
  let res: Response;
  try {
    res = await net.fetch(pathToFileURL(file).toString());
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const headers = new Headers(res.headers);
  headers.set('content-security-policy', CSP);
  headers.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: res.status, headers });
}

// Compared by scheme and host: URL gives a custom scheme's origin as "null".
const isAppUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}` === PAGE_ORIGIN;
  } catch {
    return false;
  }
};

/** Hands a link to macOS when it is one the canvas may open; anything else is dropped. */
function openOutside(url: string): void {
  try {
    shell.openExternal(validate.openExternal(url)).catch(() => { /* no app for it */ });
  } catch { /* not a link we open */ }
}

/** The Browser tab's view, added over the window's page and placed by the page. */
function createPreview(w: BrowserWindow, instance?: string): PreviewController {
  return new PreviewController({
    ...(instance ? runGuestSurface(w, grant => w.webContents.send(CHANNELS.onRunGuest + ':' + instance, grant))
      : previewSurfaces(w, here, event => { if (!w.isDestroyed()) w.webContents.send(CHANNELS.onPreviewZoom, event); })),
    openExternal: instance ? () => {} : openOutside,
    scale: () => w.webContents.getZoomFactor(),
    changed: (state) => { if (!w.isDestroyed()) w.webContents.send(instance ? CHANNELS.onRunPreview + ':' + instance : CHANNELS.onPreview, state); },
  }, previewPartition(demo !== null));
}

/** The Dock badge: the cards that really need the owner or have something to look at
    (shared/attention.ts: finished work with nothing to check is not counted), and the canvas agent when it waits on an approval or a
    question (its finished replies are read in its own panel, not counted). */
function waitingCount(s: Snapshot): number {
  const agentWaits = s.agent?.state === 'needs_you' && (s.agent.need === 'permission' || s.agent.need === 'question');
  return needsCount(s.sessions) + lookCount(s.sessions) + (agentWaits ? 1 : 0);
}

/** A card by its id; the canvas agent's session counts as one here, though it is drawn as none. */
function cardOf(s: Snapshot, cardId: string): SessionView | undefined {
  return s.sessions.find((x) => x.id === cardId) ?? (s.agent?.id === cardId ? s.agent : undefined);
}

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700,
    title: 'Agent canvas',
    titleBarStyle: 'hiddenInset',
    // Centres the traffic lights in the 44 px top bar.
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: '#0f0f0f',
    show: false,
    // A hidden test run still paints, and its timers and frames are not throttled.
    paintWhenInitiallyHidden: true,
    webPreferences: {
      backgroundThrottling: !hidden,
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: true, // will-attach-webview admits only main-issued Run invitations.
      spellcheck: false,
    },
  });
  const sendFullscreen = (active: boolean) => w.webContents.send(WINDOW_FULLSCREEN_CHANGED, active);
  w.on('enter-full-screen', () => sendFullscreen(true));
  w.on('leave-full-screen', () => sendFullscreen(false));
  w.webContents.on('dom-ready', () => sendFullscreen(w.isFullScreen()));
  const placeWindowButtons = () => {
    if (process.platform !== 'darwin' || w.isDestroyed()) return;
    // The titlebar is 44 CSS pixels high. macOS positions its 12-point buttons in window points.
    const y = Math.max(0, Math.round(22 * w.webContents.getZoomFactor() - 6));
    w.setWindowButtonPosition({ x: 16, y });
  };
  w.webContents.ipc.on(WINDOW_ZOOM_CHANGED, placeWindowButtons);
  // AppKit lays the buttons out again when another app starts or stops sharing the window.
  keepTitleBarWhileShared(w, here, placeWindowButtons);
  w.webContents.ipc.on(CHAT_MEDIA_MENU, (event, target) => {
    if (event.senderFrame === w.webContents.mainFrame && isAppUrl(w.webContents.getURL())) showMediaMenu(w, target);
  });
  w.once('ready-to-show', () => reveal(w));
  w.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  // The page never leaves itself; "Open in Claude" style links go to macOS instead.
  w.webContents.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  // Closing hides: the app keeps running in the Dock and the canvas stays current.
  w.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    w.hide();
  });
  // AGENT_CANVAS_VOICE_PREVIEW=layer opens on a scripted voice call (web/src/voice/preview.ts).
  const query = process.env.AGENT_CANVAS_VOICE_PREVIEW === 'layer' ? '?preview=layer' : '';
  void (DEV_URL === null ? w.loadURL(`${APP_ORIGIN}/index.html${query}`) : w.loadURL(`${DEV_URL}${query}`));
  return w;
}

/** Every call must come from the canvas page in our window. */
function trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return win !== null && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame && e.senderFrame !== null && isAppUrl(e.senderFrame.url);
}

const logSaveError = (err: unknown) => { process.stderr.write(`agent-canvas: sessions.json not saved: ${(err as Error).message}\n`); };

// The permissions sheet (electron/permissions.ts). The demo starts nothing real, so it reports
// everything allowed, or AGENT_CANVAS_DEMO_PERMISSIONS (the e2e test's) when that is given.
const bundleId = app.isPackaged ? appBundleId(app.getPath('exe')) : Promise.resolve(null);
const demoPermissions: PermissionsView | null = demo === null ? null
  : parsePermissionsView(process.env.AGENT_CANVAS_DEMO_PERMISSIONS) ?? { notifications: 'on', microphone: 'granted' };
/** A test notification this run that macOS refused (an unsigned build cannot post them). */
let notificationFailed = false;
async function permissionsNow(): Promise<PermissionsView> {
  if (demoPermissions) return demoPermissions;
  const [notifications, claudeCli] = await Promise.all([
    notificationState({ supported: Notification.isSupported(), bundleId: await bundleId, readPrefs: readNotificationPrefs, failed: notificationFailed }),
    findProgram('claude', acpPath),
  ]);
  return { notifications, claudeCliInstalled: claudeCli !== null, microphone: micState() };
}
/** Posts one notification, so macOS asks whether to allow them; settles once it shows or fails. */
function testNotification(): Promise<void> {
  if (demoPermissions) {
    if (demoPermissions.notifications === 'not-asked') demoPermissions.notifications = 'on';
    return Promise.resolve();
  }
  if (hidden || !Notification.isSupported()) return Promise.resolve();
  return new Promise((resolve) => {
    const n = new Notification({ title: 'Notifications are on', body: 'Agent canvas will tell you here when a session needs you.' });
    const timer = setTimeout(resolve, 4_000);
    n.once('show', () => { clearTimeout(timer); resolve(); });
    n.once('failed', () => { notificationFailed = true; clearTimeout(timer); resolve(); });
    n.show();
  });
}

// "Update ready" (electron/appUpdate.ts): an installed copy built from a checkout offers to
// rebuild itself once dev in that checkout has new commits it lacks. Dev runs and the demo
// never do; the demo shows the button with AGENT_CANVAS_DEMO_UPDATE=1 (the e2e test's), and
// pressing it there runs nothing.
declare const __AC_BUILD__: { root: string; stamp: string | null; releaseBuild: number; commit?: string | null } | undefined;
const buildInfo = typeof __AC_BUILD__ === 'undefined' ? null : __AC_BUILD__;
/** The version this Mac runs, for plan steps that install (shared/plans.ts): an installed build's
    own; a development build's package.json version says nothing of what is installed. */
const appVersion = app.isPackaged && demo === null ? app.getVersion() : undefined;
// AGENT_CANVAS_DEMO_UPDATE=held: the demo's update is on hold, with uncommitted files in two
// folders where demo sessions are working.
const demoUpdateMode = demo !== null ? process.env.AGENT_CANVAS_DEMO_UPDATE : undefined;
const demoUpdate = demoUpdateMode === '1' || demoUpdateMode === 'held';
const DEMO_ROOTS = ['/Users/demo/Documents/garden-sim', '/Users/demo/Documents/garden-dashboard'];
const DEMO_HELD = ['web/src/ReconnectDialog.tsx', 'web/src/reconnect.css', 'server/schema/explore.ts', 'server/schema/graph.ts', 'shared/schema.ts', 'web/src/dashboard/Chart.tsx'];
const DEMO_NOTES: UpdateNotes = { installed: '0.2.11', next: '0.2.13', releases: [
  { version: null, changes: [{ sha: 'demo0', text: 'Show what an update brings before it installs', kind: 'feature' }] },
  { version: '0.2.13', changes: [
    { sha: 'demo1', text: 'Diffuse the canvas grid beneath frosted holographic notes', kind: 'feature' },
    { sha: 'demo2', text: 'Give holographic notes a translucent glass surface', kind: 'feature' },
  ] },
  { version: '0.2.12', changes: [
    { sha: 'demo3', text: 'Fix the activity log jumping when a session finishes', kind: 'fix' },
    { sha: 'demo4', text: 'Angle the globe’s rings into a classic Saturn', kind: 'feature' },
  ] },
] };
/** Sessions working in the app's checkout or its worktrees, as of the last snapshot. */
const workingOnApp = (roots: string[]): number =>
  (readSnapshot?.().sessions ?? []).filter(s => s.state === 'working' && inRoots(s.cwd, roots)).length;
const updateScript = buildInfo ? path.join(buildInfo.root, 'scripts', 'update-app.sh') : null;
/** The log update-app.sh writes when run by hand, so both runs read in one place. */
const UPDATE_LOG = path.join(os.homedir(), 'Library', 'Logs', 'agent-canvas-update.log');
/** Runs update-app.sh in its own session, so it outlives this app when it quits it. */
function launchUpdate(): UpdateLaunch {
  const log = openSync(UPDATE_LOG, 'a');
  try {
    const child = spawn('/bin/zsh', [updateScript!], {
      cwd: buildInfo!.root, detached: true, stdio: ['ignore', log, log],
      // npm and node come from the login shell's PATH (a Dock launch has launchd's).
      env: { ...childEnv(process.env, acpPath), AC_UPDATE_DETACHED: '1' },
    });
    child.unref();
    return {
      onExit(cb) {
        let told = false;
        const tell = (code: number) => { if (!told) { told = true; cb(code); } };
        child.once('exit', code => tell(code ?? 1));
        child.once('error', () => tell(1));
      },
    };
  } finally {
    closeSync(log);
  }
}
/** Where update-app.sh says how far it is, and where this app answers it (appUpdate.ts). */
const UPDATE_STATE = path.join(os.homedir(), 'Library', 'Logs', 'agent-canvas-update.state.json');
const UPDATE_REPLY = path.join(os.homedir(), 'Library', 'Logs', 'agent-canvas-update.reply');
/** The demo's pretend run (AGENT_CANVAS_DEMO_UPDATE=1): it builds, then waits on one busy session. */
let demoRun: UpdateRun | null = null;
const demoNow = (phase: UpdateRun['phase']): UpdateRun => ({ phase, pid: process.pid, at: Date.now() });
let archiveProof: ReturnType<typeof runningArchive> | undefined;
const appUpdate = new UpdateWatch({
  observed: (run, live) => {
    if (!appVersion || !buildInfo?.commit || !results) return;
    const { releaseBuild, commit } = buildInfo;
    void results.followUpdate(run, live, () =>
      archiveProof ??= runningArchive(appVersion, releaseBuild, commit).catch(() => undefined)).catch(console.error);
  },
  built: demoUpdate ? 'demo-build'
    : app.isPackaged && demo === null && buildInfo?.stamp && updateScript && existsSync(updateScript) ? buildInfo.stamp : null,
  stamp: () => (demoUpdate ? Promise.resolve('demo-checkout') : sourceStamp(buildInfo!.root)),
  uncommitted: () => (demoUpdate ? Promise.resolve(demoUpdateMode === 'held' ? DEMO_HELD : []) : uncommittedInputs(buildInfo!.root)),
  notes: () => (demoUpdate ? Promise.resolve(DEMO_NOTES) : updateNotes(buildInfo!.root, app.getVersion(), buildInfo!.commit ?? null, buildInfo!.releaseBuild)),
  roots: () => (demoUpdate ? Promise.resolve(DEMO_ROOTS) : appRoots(buildInfo!.root)),
  working: workingOnApp,
  launch: demoUpdate ? () => {
    demoRun = demoNow('building');
    setTimeout(() => { if (demoRun?.phase === 'building') demoRun = demoNow('waiting'); }, 1500).unref();
    return { onExit() {} };
  } : launchUpdate,
  publish: s => { if (win !== null && !win.isDestroyed()) win.webContents.send(CHANNELS.onAppUpdate, s); },
  run: demoUpdate ? async () => demoRun : () => fs.readFile(UPDATE_STATE, 'utf8').then(parseRun, () => null),
  reply: demoUpdate
    ? (word) => { if (word === 'cancel') demoRun = demoNow('cancelled'); }
    : (word) => { void fs.writeFile(UPDATE_REPLY, `${word} ${process.pid}\n`).catch(() => {}); },
  busy: demoUpdate ? () => [{ title: 'Enable account deletion approvals on Hostly', reason: 'turn' }] : busySessions,
  // The update quits the app itself, so it neither hides and waits nor asks again: nothing busy
  // means a quit now, and Install now stops what is busy.
  quit: demoUpdate ? () => { demoRun = demoNow('installing'); } : (force) => { void quitFlow.request(force ? { force: true } : {}); },
});

/** The canvas agent's folder (invented in the demo, which starts nothing real). */
const agentCwd = demo !== null ? DEMO_AGENT_CWD : agentFolder(dataPaths().dataHome);
/** Images and files handed on with tasks, copied here so a vanished temp file cannot lose them. */
const attachmentStore = new AttachmentStore(path.join(dataPaths().dataHome, 'attachments'));
/** The agent conversations started in this run, for the quit dialog's wording. */
let reports: ProcessReports | undefined;
let operations: OperationActivity | undefined;
let results: WorkerResults | undefined;
let relay: ProjectRelay | undefined;
const requests = new AgentRequests(request => reports?.record(request.status === 'done' ? 'completed' : 'stopped', Date.now() - request.at));
let recordNoteDispatch: ((id: string, noteId: string, at: number) => void) | undefined;
let refreshPlanLinks: ((id: string) => void) | undefined;
let taskPushPending = false;
type WorkerState = import('../shared/chat.ts').ChatState;
function taskChanged(id: string, update: TaskUpdate, state?: WorkerState, interrupted = false): void {
  if (demo === null && update.op === 'meta' && update.patch.turn) queueMicrotask(() => running?.engineChanged?.());
  if (state && update.op === 'upsert') {
    if (update.item.kind === 'user' && !update.item.queued) relay?.statusTurn(id, update.item.text);
    const noteId = dispatchedNote(update.item, state);
    if (noteId) recordNoteDispatch?.(id, noteId, update.item.at);
  }
  if (state) operations?.update(id, update, state, interrupted, key => results?.operation(key, id));
  if (state && update.op === 'meta' && update.patch.turn === 'idle') relay?.idle(id, state);
  if (state) results?.update(id, update, state, interrupted);
  if (update.op === 'meta' && update.patch.turn === 'idle') refreshPlanLinks?.(id);
  if (requests.update(id, update)) queueSnapshotPush();
}
function queueSnapshotPush() {
  if (taskPushPending) return;
  taskPushPending = true;
  queueMicrotask(() => {
    taskPushPending = false;
    if (readSnapshot) win?.webContents.send(CHANNELS.onSnapshot, readSnapshot());
  });
}
const codexTask = (id: string, u: ChatUpdate, state?: WorkerState, interrupted?: boolean) => taskChanged(CODEX_PREFIX + id, u, state, interrupted);
const agentIds = new Set<string>();
/** Set once the sessions file is loaded: starts a session as the New session dialog does. */
let delegateTask: ((req: TaskRequest, from?: BriefFrom | null) => Promise<string>) | null = null;
let projectFor: (id: string) => ProjectProfile | undefined = () => undefined;
/** The safety level saved for a card (shared/safety.ts): null when none was, undefined for the
    app's own coordinators, which have no level. Set once the sessions file is loaded. */
let savedSafety: (cardId: string) => SafetyLevel | null | undefined = () => null;

/** What the agent's tools reach of the app. It is built before the store and the engines exist
    (the Claude engine needs it), so each call looks them up when it is made. */
const canvasApi: CanvasApi = {
  snapshot: () => {
    if (running === null) throw new Error('Agent canvas is still starting');
    return readSnapshot?.() ?? running.source.snapshot();
  },
  applyLayout: (op) => {
    if (running === null) throw new Error('Agent canvas is still starting');
    running.source.applyLayout(zoneNames.forSave(validate.layoutOp(op)));
  },
  startSession: (req) => {
    if (!delegateTask) throw new Error('Agent canvas is still starting');
    return delegateTask(req);
  },
  findFolders: (query, limit) => findFolders(query, limit),
  folderKind: (p) => (demo !== null ? demoFolderKind(p) : folderKind(p)),
  openSession: (id) => {
    if (quitFlow.phase !== 'idle') throw new Error('Agent canvas is quitting, so its window stays closed');
    if (win === null || win.isDestroyed()) throw new Error('Agent canvas has no window open');
    win.webContents.send(CHANNELS.onOpenSession, id);
    if (hidden) return;
    if (win.isMinimized()) win.restore();
    win.show();
    // The owner asked for it, so the app comes to the front over whichever app is active.
    app.focus({ steal: true });
    win.focus();
  },
  keepAttachments: (paths) => attachmentStore.keep(paths),
  // Only the agents shown in New session: the Claude and Codex adapters stay out unless turned on.
  acpAgents: async () => (await acpViews((settingsFile?.get().acpAgents ?? []).filter(showsInNewSession))).map((a) => ({ id: a.id, name: a.name, installed: a.path !== null })),
  usageSummary: (period) => {
    if (usage === null) throw new Error('Agent canvas is still starting');
    return usage.summary(period);
  },
  notes: {
    importFile: (file) => {
      if (noteImages === null) throw new Error('Agent canvas is still starting');
      return noteImages.importFile(file);
    },
  },
  threads: {
    list: () => threads?.list() ?? [],
    apply: (op) => threads?.apply(op) ?? false,
  },
  voiceStage: (tool, args) => voice.voiceStage(tool, args),
  ui: {
    state: () => agui.hub.state(),
    request: (action, args) => agui.hub.request(action, args),
    addWidget: (w) => agui.hub.addWidget(w),
  },
  now: Date.now,
};

/** The demo agent's tool calls run the real handlers (docs/agui.md). */
const demoAgentTool = (name: string, args: Record<string, unknown>) => {
  const tool = [...CANVAS_TOOLS, ...UI_TOOLS].find((t) => t.name === name);
  return tool ? tool.handler(canvasApi, args) : Promise.resolve({ text: `Unknown tool ${name}.`, isError: true });
};

/** The AG-UI layer (docs/agui.md): the canvas agent's runs, the shared UI state and the page's hands. */
const agui = createAguiMain({
  window: () => win,
  trusted: (e) => trusted(e),
  file: demo !== null ? null : path.join(dataPaths().dataHome, 'agent-widgets.json'),
});

/** Where sessions' artifacts are kept (AGENTS.md "Artifacts"): app data, never a repository. The
    demo's are in its throwaway profile. Sessions started here are told it as AGENT_CANVAS_ARTIFACTS. */
const ARTIFACTS_ROOT = demo !== null ? path.join(app.getPath('userData'), 'artifacts') : artifactsRoot(dataPaths().dataHome);
/** Sessions' plans, task lists, diffs and walkthroughs, and the owner's comments on them (electron/artifacts.ts). */
const artifacts = createArtifactsMain({
  window: () => win,
  trusted: (e) => trusted(e),
  root: ARTIFACTS_ROOT,
  demo: demo !== null,
  sessions: () => readSnapshot?.().sessions ?? [],
  runs: () => readSnapshot?.().runs ?? [],
  control: () => canvasApi.control,
  fetchFile: (url, init) => net.fetch(url, init),
});

/** The browser agent (electron/browser.ts, docs/browser.md): the sessions' browser tools, their
    live view, and the separate app instance for "verify in the installed app". Chromium is
    downloaded on first use into ~/Library/Application Support/Agent canvas/browser (the demo's
    own throwaway folder, which downloads nothing unless a test names a folder). What it asks of
    the chats is bound once they exist (registerIpc). */
let browserAsk: (cardId: string, ask: import('../server/browser/offer.ts').OwnerAsk) => Promise<import('../shared/chat.ts').ApprovalAnswer> = async (_, ask) => { ask.onDismiss?.(); return 'deny'; };
let browserSafety: (cardId: string) => SafetyLevel | null = () => null;
let browserTask: (cardId: string) => string = () => '';
const browser = createBrowserMain({
  window: () => win,
  trusted: (e) => trusted(e),
  dir: process.env.AGENT_CANVAS_BROWSER_DIR || (demo !== null ? path.join(app.getPath('userData'), 'browser') : path.join(app.getPath('appData'), 'Agent canvas', 'browser')),
  canDownload: demo === null || process.env.AGENT_CANVAS_BROWSER_DIR !== undefined,
  artifactsDir: (cardId) => artifacts.store.dirOf(cardId),
  // Read again at once, so a screenshot or a recording shows on the card and in the Walkthrough.
  artifactsChanged: (cardId) => {
    const s = readSnapshot?.().sessions.find((x) => x.id === cardId);
    void artifacts.store.get(cardId, s ? { cwd: s.cwd || null, name: s.name, startedAt: s.startedAt } : {}).catch(() => {});
  },
  safety: (cardId) => browserSafety(cardId),
  taskText: (cardId) => browserTask(cardId),
  sessionName: (cardId) => readSnapshot?.().sessions.find((x) => x.id === cardId)?.name || null,
  ask: (cardId, ask) => browserAsk(cardId, ask),
});
process.on('exit', () => { void browser.stop(); });

/** The design boards' MCP server (`canvas_design`, docs/design-mcp.md), offered to every work
    session beside the browser's. Its edits ask the owner under Strict, as the browser does. */
let designRoots: () => string[] = () => [];
const findAssets = projectAssetSearch(() => designRoots(), (card, ask) => browserAsk(card, ask));
const design = createDesignMain({
  background: () => canvasApi.background,
  findAssets,
  boards: () => mindBoards,
  roots: () => designRoots(),
  pageUrl: (query) => DEV_URL === null ? `${APP_ORIGIN}/index.html${query}` : `${DEV_URL}${query}`,
  trusted: (e) => trusted(e),
  safety: (cardId) => browserSafety(cardId),
  ask: (cardId, ask) => browserAsk(cardId, ask),
  version: app.getVersion(),
});
process.on('exit', () => { design.stop(); });
const sessionTools = combineOffers(browser.offer, design.offer);

/** The local neural voices (electron/voice/neural/): downloaded on first use into
    ~/Library/Application Support/Agent canvas/voices (the demo's own throwaway folder in a demo
    run, which downloads nothing), spoken by a helper process (neuralWorker.js beside main.js). */
const neural = createNeural({
  dir: process.env.AGENT_CANVAS_VOICES_DIR || (demo !== null ? path.join(app.getPath('userData'), 'voices') : path.join(app.getPath('appData'), 'Agent canvas', 'voices')),
  spawn: process.platform === 'darwin' && process.arch === 'arm64'
    ? (dir) => utilityProcess.fork(path.join(here, 'neuralWorker.js'), [dir], { serviceName: 'Agent canvas voices', stdio: 'ignore' })
    : null,
  push: (s) => { if (win && !win.isDestroyed()) win.webContents.send(VOICE_CHANNELS.onNeural, s); },
  canDownload: demo === null || process.env.AGENT_CANVAS_VOICES_DIR !== undefined,
});
process.on('exit', () => neural.stop());

/** Voice calls with the canvas agent (electron/voice/voiceMain.ts). The listener is unpacked
    beside app.asar in a packaged app, as the SDK's binary is. */
const voice = createVoiceMain({
  neural,
  window: () => win,
  trusted: (e) => trusted(e),
  api: canvasApi,
  tools: [...CANVAS_TOOLS, ...UI_TOOLS],
  // Off a call, the stage is the page's to keep (docs/agui.md): the agent panel puts cards up too.
  stage: (tool, args) => agui.hub.request('stage', { tool, args }),
  dataHome: dataPaths().dataHome,
  demo: demo !== null,
  silent: hidden,
  director: demo !== null ? null : createDirector({ sdk: realSdk, cwd: dataPaths().dataHome, env: childEnv(process.env) }),
  listenerPath: process.platform === 'darwin' ? path.join(here, 'voice', 'listen').replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`) : null,
  infoPlist: process.platform === 'darwin' ? path.join(path.dirname(app.getPath('exe')), '..', 'Info.plist') : null,
  fakeListener: process.env.AGENT_CANVAS_DEMO_LISTENER === '1',
});

function registerIpc(source: RunningSource['source'], all: Engines, sessions: SessionsFile, settings: SettingsFile, store: RunStore, notes: ChatNotes, checks: OwnerChecks): ChatHub {
  const accountProfiles: AccountProfiles | undefined = demo !== null ? undefined : {
    nativeHomes: { codex: dataPaths().codexHome, claude: path.join(os.homedir(), '.claude') },
    agents: () => settings.get().acpAgents,
    read: async (provider, directory) => {
      const env = childEnv(process.env, acpPath);
      const reader = provider === 'claude'
        ? new ClaudeEngine({ claudeHome: directory, env: { ...env, CLAUDE_CONFIG_DIR: directory } })
        : new CodexEngine({ codexPath: null, resolveCodexPath: () => findCodex(), env: { ...env, CODEX_HOME: directory } });
      try { return await reader.account(); }
      finally { await reader.stop(); }
    },
  };
  const accountReader = interactiveAccounts(all, accountProfiles);
  const invalidateAccounts = () => { models.invalidateClaude(); accountReader.clear(); accountsChanged(); };
  /** Named subscription profiles that can run a project orchestrator through their adapter. A
      signed-out or API-key login is no choice; one that could not be read stays, with its reason. */
  const profileBackends = async (known?: Promise<AccountsView>): Promise<ProfileBackend[]> => {
    if (!accountProfiles) return [];
    const view = await (known ?? accountReader.read('due', () => {}));
    const out: ProfileBackend[] = [];
    for (const agent of settings.get().acpAgents) {
      const login = adapterLogin(agent);
      const route = view.adapterRoutes?.[agent.id];
      if (!login?.directory || !route?.profileId) continue;
      const account = view.profiles?.find(p => p.provider === route.provider && p.profileId === route.profileId);
      if (!account || loginSignedOut(account) || (account.signedIn && account.subscription === false)) continue;
      const program = await findProgram(agent.command, acpPath);
      const reason = !program ? `Install ${agent.command} to run an orchestrator on this profile.`
        : account.unavailable ? account.note ?? 'Could not verify this login. Refresh Account.' : undefined;
      out.push({ agent: agent.id, provider: login.provider, account: `${login.provider === 'claude' ? 'Claude' : 'Codex'} · ${agent.name}`, ...(reason && { reason }) });
    }
    return out;
  };
  const profileStatus = async (agentId: string) => {
    const backend = (await profileBackends()).find(b => b.agent === agentId);
    if (!backend) throw new Error('This subscription profile is signed out or was removed. Choose another orchestrator.');
    if (backend.reason) throw new Error(backend.reason);
    return backend;
  };
  const checkLogin = (req: Pick<NewSessionRequest, 'provider' | 'agent' | 'loginBinding'>) => verifyStartLogin(req, all, accountProfiles, invalidateAccounts);
  const chats = new ChatHub({
    route: chatRouter(id => cardOf(source.snapshot(), id)?.provider, all),
    stream: cardId => {
      let agentStream: ((update: ChatUpdate) => void) | undefined;
      return (update, state) => {
        win?.webContents.send(chatChannel(cardId), update);
        artifacts.chatChanged(cardId, update.op === 'meta' && update.patch.turn === 'idle');
        if (!agentStream && (isAgentDirectory(agentCwd, state?.cwd ?? '') || agentIds.has(cardId) || source.snapshot().agent?.id === cardId)) {
          agentStream = agui.hub.chatStream(cardId);
        }
        agentStream?.(update);
      };
    },
    title: (cardId) => cardOf(source.snapshot(), cardId)?.name ?? '',
    notes: (cardId, state) => notes.merge(cardId, state),
  });
  const boardsHome = demo !== null ? app.getPath('userData') : dataPaths().dataHome;
  const sources = mindBoardSources({
    attachmentDir: attachmentStore.root, grantsDir: path.join(boardsHome, 'mind-board-grants'),
    cwd: id => source.snapshot().sessions.find(s => s.id === id)?.cwd, runs: () => store.runs(),
    artifactFile: (session, media) => artifacts.store.mediaFile(session, media),
    artifactList: async session => (await artifacts.store.get(session)).media,
  });
  const policyOn = demo === null || process.env.AGENT_CANVAS_DEMO_MODEL_POLICY === '1';
  const models = modelOptions(all, settings, policyOn);
  const { catalog, catalogErrors, providerOptions, pairsFor, liveProfiles, optionsFor, resolved } = models;
  const coordinatorModel = async (provider: Provider, profile?: string, agent?: string, connection?: AgentConnection) => {
    if (!policyOn) {
      if (!profile) return { model: null, effort: null };
      const models = (await optionsFor(provider)).models;
      const [model, effort] = profile.split('|');
      if (!model || !effort || !models.find(m => m.id === model)?.efforts?.includes(effort)) throw new Error('The selected model and thinking level are unavailable.');
      return { model, effort };
    }
    const available = await liveProfiles(provider, agent, connection === 'claude-api');
    if (profile === undefined) return chooseProfile(provider, available, settings.get().defaults[provider]);
    const selected = available.find(p => profileId(p) === profile);
    if (!selected) throw new Error('This model and thinking level is no longer enabled for the selected connection.');
    return selected;
  };
  /** The canvas agent's backend now: its connection, or a named profile on that provider's login. */
  const canvasBackend = (): OrchestratorBackend => {
    const { agentConnection: connection, agentProfile: agent } = settings.get();
    return agent && !usesAgentKey(connection) ? { connection, agent } : { connection };
  };
  /** One of the canvas agent's conversations, on any backend, also one it moved on from. */
  const canvasChat = (cardId: string) => Object.values(sessions.globeChats()).includes(cardId)
    || sessions.switches().some(s => s.slot === 'canvas' && (s.from === cardId || s.to === cardId));
  /** The canvas agent on a named profile runs through the adapter as a coordinator: its own
      instructions and tools, never the work tools (docs/acp.md). */
  const canvasProfile = (connection: AgentConnection) => canvasAgentProfile({
    voiceGate: (tool, args) => voice.voiceGate(tool, args), toolRan: (name, args, r) => agui.hub.toolRan(name, args, !r.isError, r.text),
  }, connection);
  /** The app's own coordinators (the canvas agent, a project orchestrator) have no safety level. */
  const isCoordinator = (cardId: string) => canvasChat(cardId) || agentIds.has(cardId) || !!sessions.role(cardId) || source.snapshot().agent?.id === cardId;
  recordNoteDispatch = (id, noteId, at) => {
    if (!isCoordinator(id) || !source.snapshot().layout.notes?.some(n => n.id === noteId && n.sharedWith?.includes(id))) return;
    const role = sessions.role(id);
    const name = role ? `Orchestrator · ${path.basename(role.folder)}`.slice(0, 160) : 'Canvas agent';
    source.applyLayout({ type: 'editNote', id: noteId, patch: { dispatched: { recipient: id, name, at } } });
  };
  savedSafety = cardId => (isCoordinator(cardId) ? undefined : sessions.settings(cardId).safety ?? null);
  // The browser desk reads a session's level as its chat shows it, asks the owner on an approval
  // card in that chat, and takes the sites a task names from the prompts the owner sent.
  browserSafety = cardId => chats.state(cardId)?.safety ?? savedSafety(cardId) ?? null;
  browserTask = cardId => [
    cardOf(source.snapshot(), cardId)?.lastPrompt ?? '',
    ...(chats.state(cardId)?.items ?? []).flatMap(i => (i.kind === 'user' ? [i.text] : [])),
  ].join('\n');
  browserAsk = async (cardId, ask) => {
    const { engine, engineId } = chats.route(cardId);
    if (engine.askOwner) return engine.askOwner(engineId, ask);
    ask.onDismiss?.();
    return 'deny';
  };
  /** Open threads know their folder's config. Other cards use only the unscoped default. */
  const codexMode = (cardId?: string) => {
    const state = cardId ? chats.state(cardId) : null;
    return state ? state.ownMode ?? null : (all.codex as { ownMode?: string | null }).ownMode ?? null;
  };
  const ownMode = async (provider: SessionProvider, cardId?: string): Promise<string | null> => {
    if (provider !== 'codex') return null;
    const mode = codexMode(cardId);
    return mode ?? (cardId && chats.state(cardId) ? null : (await all.codex.options()).mode);
  };
  // Who may set a level, and to what (server/safety/desk.ts): the owner's click any level, anything
  // else at most Auto for a session it starts, and only ever lower afterwards.
  const desk = new SafetyDesk({
    provider: cardId => cardOf(source.snapshot(), cardId)?.provider ?? chats.state(cardId)?.provider ?? null,
    coordinator: isCoordinator,
    saved: cardId => sessions.settings(cardId),
    save: (cardId, patch) => sessions.setSettings(cardId, patch),
    own: ownMode,
    apply: applySafety(chats),
    changed: () => win?.webContents.send(CHANNELS.onSnapshot, snapshot()),
  });

  const starts = new StartRequests();
  let snapshotSequence = 0;
  const commands = sessionCommands({
    chats, sessions, settings, all, desk, policyOn, models, checkLogin, isCoordinator,
    folder: demo !== null ? demoFolderKind : folderKind,
    started: session => running?.started?.(session), logSaveError,
    changed: () => win?.webContents.send(CHANNELS.onSnapshot, snapshot()),
  });
  const { start } = commands;
  canvasApi.setSafety = (id, level) => commands.setSafety(id, level, 'agent');

  /** The engine and its id for a card the page names. */
  const target = (id: unknown) => {
    const cardId = validate.sessionId(id);
    return { cardId, ...chats.route(cardId) };
  };
  const demoKeys: Record<Provider, boolean> = { claude: false, codex: false };
  const hasKey = (p: Provider) => demo !== null ? Promise.resolve(demoKeys[p]) : hasAgentKey(p);
  /** `known`: a login already read (the provider menus pass the shared account cache's, so they
      agree with Account and the rail); otherwise it is read now. A login that could not be read
      says so rather than claiming it is signed out. */
  const agentStatus = async (connection: AgentConnection, known?: ProviderAccount) => {
    const provider = providerOf(connection);
    const banner = connection === 'claude-api' ? null : all[provider].banner;
    const missing = usesAgentKey(connection) && !await hasKey(provider);
    const account = usesAgentKey(connection) ? undefined : known ?? await all[provider].account();
    return { provider, reason: connectionBlock(connection, { account, missingKey: missing, banner }) } as const;
  };

  const workerReason = async (provider: Provider, known?: ProviderAccount) => {
    const engine = all[provider];
    if (engine.banner && isBlockingBanner(engine.banner)) return engine.banner;
    const account = known ?? await engine.account();
    return account.signedIn ? null : account.note || `Sign in to ${provider} to start a worker.`;
  };
  const checkWorker = async (provider: Provider) => {
    const reason = await workerReason(provider);
    if (reason) throw new Error(reason);
  };
  const checkConversation = async (id: string) => {
    const role = sessions.role(id);
    if (!role?.profile) return;
    if (role.agent) { await coordinatorModel((await profileStatus(role.agent)).provider, role.profile, role.agent); return; }
    const { provider, reason } = await agentStatus(role.connection);
    if (reason) throw new Error(reason);
    await coordinatorModel(provider, role.profile, undefined, role.connection);
  };
  const sendToChat = (id: string, text: string, images: ImageRef[], worker = false) =>
    commands.sendToChat(id, text, images, worker, checkConversation);
  const runs: RunsApi = {
    views: () => scheduler?.views() ?? [],
    maxRunning: () => store.maxRunning(),
    apply: (op, by) => store.apply(op, by),
    queue: draft => store.queue(draft),
    resolvePlan: id => store.resolvePlan(id),
    hasPlan: id => store.run(id)?.target.kind === 'new',
    assignment: key => store.runs().find(r => r.requestKey === key && r.state !== 'started'),
    messages: id => store.messagesFor(id),
  };
  canvasApi.runs = runs;
  /** Plans with a queued chat's plan:<run> read as the chat it started, once it has. */
  const automatedPlans = (): BoardPlan[] => (plans?.all() ?? []).map(p => p.steps.some(st => st.chat?.startsWith('plan:'))
    ? { ...p, steps: p.steps.map(st => (st.chat?.startsWith('plan:') ? { ...st, chat: store.resolvePlan(st.chat) } : st)) } : p);
  const boardPlans = () => checks.attach(automatedPlans());
  const plansApi: PlansApi | undefined = plans ? {
    get: owner => plans!.get(owner), put: plan => plans!.put(plans!.get(plan.owner)?.createdAt === plan.createdAt ? plan : { ...plan, operation: operations?.request(plan.owner) }), remove: owner => plans!.remove(owner), now: () => Date.now(),
    context: () => ({ sessions: withEffort(source.snapshot().sessions), runs: runs.views(), plans: boardPlans(), workerAssignments: results?.assignments(), resolve: id => store.resolvePlan(id), ...(appVersion ? { appVersion } : {}) }),
  } : undefined;
  canvasApi.plans = plansApi;
  // A step linked to a queued chat follows the chat it started as, across restarts.
  if (plans) followStartedRuns(plans, store);
  /** What the agents' stop and messages to busy chats reach of the engines (server/agent/chatControl.ts). */
  const runsTurn = (id: string) => {
    const { engine, engineId } = chats.route(id);
    return engine.busy().some(b => b.sessionId === engineId) || chats.state(id)?.turn === 'running';
  };
  const control: ChatControlDeps = {
    session: id => source.snapshot().sessions.find(s => s.id === id),
    turn: async id => {
      const { engine } = chats.route(id);
      // Agent control uses an unguarded send. Keep ACP on the durable queue here.
      // Only the guarded composer and queue promotion can use the Codex ACP extension.
      return { runsHere: runsTurn(id), steers: supportsSteering(engine.provider) && !chats.state(id)?.steeringUnavailable };
    },
    // The Stop button's own path: the provider records a stop by the owner, not an interruption.
    interrupt: id => chats.withChat(id, async () => {
      const { engine, engineId } = chats.route(id);
      await engine.interrupt(engineId);
    }),
    send: (id, text, images, chatKind) => commands.sendControl(id, text, images, runsTurn, chatKind),
    note: (id, text) => {
      const { note, saved } = notes.add(id, text);
      chats.note(id, note);
      saved.catch((err: unknown) => process.stderr.write(`agent-canvas: chatNotes.json not saved: ${(err as Error).message}\n`));
    },
    attachments: paths => attachmentStore.keep(paths),
    runs,
    settled: async (id, ms) => {
      const until = Date.now() + ms;
      for (;;) {
        const card = source.snapshot().sessions.find(s => s.id === id);
        if ((!runsTurn(id) && card?.state !== 'working') || Date.now() >= until) return card;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    },
  };
  canvasApi.control = control;
  // Only an owner send grants this project chat access to the linked source.
  const shareSource = (id: string, noteId?: string) => {
    if (noteId) source.applyLayout({ type: 'editNote', id: noteId, patch: { shareWith: id } });
  };
  const attachedId = (value: unknown, text: string) => value === undefined ? undefined : attachedNoteId(value, text, source.snapshot().layout.notes ?? []);
  const ownerAttachments = async (m: { text: string; images: ImageRef[] }, noteId?: string) =>
    noteId && m.images.length ? { ...m, text: attachmentInstructions(m.text, await attachmentStore.keepImages(m.images)) } : m;
  const access = new AccessRequests({
    sessions: () => source.snapshot().sessions, role: id => sessions.role(id), coordinator: isCoordinator,
    folders: projectFolders, saved: id => sessions.settings(id), acp: all.acp, chats, commands,
    publish: view => win?.webContents.send(CHANNELS.onAccessRequest + ':' + view.origin, view),
  });
  const profiles = workerProfiles({
    permissions: () => settings.get().modelPermissions,
    agents: () => settings.get().acpAgents,
    banner: provider => all[provider].banner,
    verify: req => verifyStartLogin(req, all, accountProfiles),
    options: optionsFor,
  });
  canvasApi.background = {
    profiles: demo === null ? profiles.list : undefined,
    mainCanvas: () => sessions.globeChat(backendKey(canvasBackend())) ?? undefined,
    snapshot: canvasApi.snapshot, applyLayout: canvasApi.applyLayout, coordinator: isCoordinator,
    folders: folder => demo !== null ? Promise.resolve([path.resolve(folder)]) : projectFolders(folder),
    activeProject(id, folder) {
      const role = sessions.role(id);
      return !!role && role.folder === folder && !historicalOrchestrator(role);
    },
    preview: folder => projectRuns?.status(folder),
    flags: args => agui.hub.request('chat_flags', args),
    mayEdit: async (id, detail) => browserSafety(id) !== 'strict' ||
      await browserAsk(id, { title: 'Change the canvas?', detail, alwaysLabel: null }) !== 'deny',
    artifactDirectory: id => artifacts.store.dirOf(id),
  };
  const actions: ProjectActions = {
    relay: () => relay,
    requestFullAccess: (origin, folder, ids) => access.prepare(origin, folder, ids),
    findAssets,
    readAttachedNote: (owner, id) => readSharedSource(source.snapshot().layout.notes ?? [], owner, id),
    observe: event => reports?.record(event),
    deliver: (...args) => results!.deliver(...args),
    retryOf: (origin, worker, operation) => results?.retryOf(origin, worker, operation),
    creationReceipt: (origin, key) => results?.creationReceipt(origin, key),
    operation: id => operations?.request(id),
    previousCreate: (origin, key) => results?.previousCreate(origin, key),
    failure: (incident, upstream) => {
      const plan = upstream && isPlanId(upstream) ? store.run(runOfPlan(upstream)) : undefined;
      if (plan?.target.kind === 'new' && plan.by === 'orchestrator' && plan.returnTo === incident.origin) {
        reports?.failure(incident, plan.id, plan.startedId);
        return;
      }
      const worker = upstream && store.resolvePlan(upstream);
      const delivery = worker && incident.origin ? results?.reference(incident.origin, worker) : undefined;
      reports?.failure(incident, delivery, worker);
    },
    follow: kind => reports?.follow(kind),
    runs,
    control,
    sessions: () => withEffort(source.snapshot().sessions),
    folders: folder => demo !== null ? Promise.resolve([path.resolve(folder)]) : projectFolders(folder),
    isOrchestrator: id => !!sessions.role(id),
    options: demo === null ? profiles.options : optionsFor,
    validateWorkerProfile: async req => {
      const pairs = req.provider === 'acp' ? pairsFor(req.agent) : req.provider;
      if (policyOn && pairs) await resolved(pairs, req.model, req.effort, req.agent);
      if (req.provider !== 'acp') await checkWorker(req.provider);
    },
    create: (req, title, chatKind) => start(validate.newSession(req), { title, chatKind, by: 'agent' }),
    setSafety: (id, level) => commands.setSafety(id, level, 'agent'),
    send: async (id, text, images, chatKind) => {
      await sendToChat(id, text, images, true);
      if (chatKind) await sessions.setSettings(id, { chatKind }).catch(logSaveError);
    },
    rename: async (id, title) => {
      const { engine, engineId } = chats.route(id);
      if (!engine.rename) throw new Error('This provider cannot rename chats.');
      await engine.rename(engineId, title);
    },
    attachments: paths => attachmentStore.keep(paths),
    knowledge: knowledge?.hook,
    workflows: workflowsMain?.service,
    plans: plansApi,
    orchestratorId: folder => sessions.project(folder)?.id ?? null,
    // A turn that handed work on finishes without "Done": the workers' own cards report back.
    delegated: (folder, origin) => {
      const id = origin ?? sessions.project(folder)?.id;
      if (id) running?.handedOff?.(id);
    },
  };
  projectFor = id => {
    const role = sessions.role(id);
    if (role) return projectProfile(role, actions);
    // Only over ACP: the native engines know the canvas agent by its folder (agentExtras, codexAgentOptions).
    if (!id.startsWith('acp:') || !canvasChat(id)) return undefined;
    const key = Object.entries(sessions.globeChats()).find(([, chat]) => chat === id)?.[0];
    const profile = canvasProfile(parseBackendKey(key)?.connection ?? 'claude-login');
    profile.bind?.(id);
    return profile;
  };
  const savedProfile = (id: string) => {
    const { model, effort } = sessions.settings(id);
    return model && effort ? profileId({ model, effort }) : undefined;
  };
  const handoffs = new ProjectHandoffs();
  const backendChats = new GlobeChats(sessions);
  const delegate = async (cwd: string, text: string, images: ImageRef[], attachments: Attachment[] = [], profile?: string, from?: BriefFrom, selectedConnection?: AgentConnection, agentId?: string) => {
    const [folder] = await actions.folders(cwd);
    if (!folder) throw new Error('Choose a project folder.');
    if (folder === agentCwd || folder.startsWith(agentCwd + path.sep)) throw new Error('Choose a project folder.');
    const checkout = demo === null ? await fs.realpath(cwd) : cwd;
    // The project's knowledge base: its pinned and matching entries go in as background notes.
    const known = await withKnowledge(knowledge?.hook, folder, text, 'orchestrator');
    // Pasted images are kept as files too, so the orchestrator can hand them on by path.
    const kept = [...await attachmentStore.keepImages(images), ...attachments];
    await sources.grant(folder, kept);
    const { text: composed, images: shown } = await orchestratorMessage(checkout === folder ? known.text : `Requested checkout: ${checkout}\n\n${known.text}`,
      kept);
    // A brief the canvas agent hands on shows compact in the orchestrator's chat (shared/brief.ts).
    const brief = from ? markBrief(composed, { from }) : composed;
    return handoffs.dispatch(folder, async () => {
      const primary = sessions.project(folder);
      if (selectedConnection && (!primary || !profile || (!agentId && settings.get().hiddenBackends?.includes(selectedConnection)))) throw new Error('Choose an enabled connection for this project.');
      const existing = selectedConnection ? sessions.conversations().find(c => !historicalOrchestrator(c) && c.folder === folder && c.connection === selectedConnection &&
        c.agent === agentId && (c.profile ?? savedProfile(c.id)) === profile) : primary;
      if (existing) {
        await sendToChat(existing.id, brief, shown);
        return existing.id;
      }
      // A project's first orchestrator runs where the canvas agent does, a named profile included.
      const fallback = canvasBackend();
      const connection = selectedConnection ?? fallback.connection;
      agentId ??= selectedConnection ? undefined : fallback.agent;
      if (agentId) {
        // A named subscription profile: the orchestrator runs through that profile's adapter.
        const backend = await profileStatus(agentId);
        if (`${backend.provider}-login` !== connection) throw new Error('Choose a subscription profile.');
        const project = projectProfile({ folder, connection }, actions);
        const { model, effort } = await coordinatorModel(backend.provider, profile, agentId);
        const id = await start({ provider: 'acp', agent: agentId, cwd: folder, model, effort, mode: null, text: brief, images: shown },
          { project, title: `${modelLabel(backend.provider, model, effort)} orchestrator · ${backend.account} · ${path.basename(folder) || folder}`, by: 'owner', checkLogin: true });
        await sessions.recordProject({ folder, connection, id, profile, agent: agentId });
        win?.webContents.send(CHANNELS.onSnapshot, snapshot());
        return id;
      }
      const { provider, reason } = await agentStatus(connection);
      if (reason) throw new Error(reason);
      const project = projectProfile({ folder, connection }, actions);
      const { model, effort } = await coordinatorModel(provider, profile, undefined, connection);
      const name = selectedConnection ? modelLabel(provider, model, effort) + ' orchestrator' : 'Project orchestrator';
      const id = await start({ provider, cwd: folder, model, effort, mode: provider === 'codex' ? 'full-access' : 'bypassPermissions', text: brief, images: shown },
        { project, title: `${name} · ${path.basename(folder) || folder}` });
      await sessions.recordProject({ folder, connection, id, ...(selectedConnection && { profile }) });
      win?.webContents.send(CHANNELS.onSnapshot, snapshot());
      return id;
    }).then(id => { void known.attach(id); return id; });
  };
  /** A new canvas agent conversation on a backend: the native engine in the connection's agent
      folder, or a named profile's adapter (ACP) in that profile's agent folder. */
  const startCanvasChat = async (backend: OrchestratorBackend, m: { text: string; images: ImageRef[] }, profile?: string): Promise<string> => {
    const at = Date.now();
    if (backend.agent) {
      const { provider } = await profileStatus(backend.agent);
      const cwd = profileDirectory(agentCwd, backend.agent);
      if (demo === null) await fs.mkdir(cwd, { recursive: true, mode: 0o700 });
      const { model, effort } = await coordinatorModel(provider, profile, backend.agent);
      const id = await start({ provider: 'acp', agent: backend.agent, cwd, model, effort, mode: null, ...m },
        { project: canvasProfile(backend.connection), title: 'Canvas agent', by: 'owner', checkLogin: true });
      agentIds.add(id);
      return id;
    }
    const { provider, reason } = await agentStatus(backend.connection);
    if (reason) throw new Error(reason);
    const cwd = agentDirectory(agentCwd, backend.connection);
    if (demo === null) await fs.mkdir(cwd, { recursive: true, mode: 0o700 });
    const { model, effort } = await coordinatorModel(provider, profile, undefined, backend.connection);
    const engineId = await all[provider].start({
      provider, cwd, model, effort, mode: provider === 'claude' ? 'bypassPermissions' : 'full-access', ...m,
    });
    const id = provider === 'codex' ? CODEX_PREFIX + engineId : engineId;
    agentIds.add(id);
    sessions.setSettings(id, { model, effort }).catch(logSaveError);
    running?.started?.({ id, provider, cwd, text: m.text, at });
    return id;
  };

  /** A project's orchestrator conversation on a backend, its first message given. */
  const startProjectChat = async (folder: string, backend: OrchestratorBackend, text: string): Promise<string> => {
    const project = projectProfile({ folder, connection: backend.connection }, actions);
    if (backend.agent) {
      const profile = await profileStatus(backend.agent);
      const { model, effort } = await coordinatorModel(profile.provider, undefined, backend.agent);
      return start({ provider: 'acp', agent: backend.agent, cwd: folder, model, effort, mode: null, text, images: [] },
        { project, title: `Project orchestrator · ${profile.account} · ${path.basename(folder) || folder}`, by: 'owner', checkLogin: true });
    }
    const { provider, reason } = await agentStatus(backend.connection);
    if (reason) throw new Error(reason);
    const { model, effort } = await coordinatorModel(provider, undefined, undefined, backend.connection);
    return start({ provider, cwd: folder, model, effort, mode: provider === 'codex' ? 'full-access' : 'bypassPermissions', text, images: [] },
      { project, title: `Project orchestrator · ${path.basename(folder) || folder}` });
  };

  /** Where a backend's login keeps its conversations: its provider and home folder. Null for an
      adapter with settings of its own, whose folder the app does not know. */
  const loginHome = (b: OrchestratorBackend): { provider: Provider; home: string } | null => {
    const { claudeHome, codexHome } = dataPaths();
    if (!b.agent) return providerOf(b.connection) === 'claude' ? { provider: 'claude', home: claudeHome } : { provider: 'codex', home: codexHome };
    const agent = settings.get().acpAgents.find(a => a.id === b.agent);
    const login = agent ? adapterLogin(agent) : null;
    return login?.directory ? { provider: login.provider, home: login.directory } : null;
  };

  /** Moves the conversation itself to a login of the same provider: its transcript is copied into
      that login's home and the conversation goes on there with its whole history. Null when that
      cannot be done (another provider, the same home, the conversation still loaded there, or a
      copy there that went on by itself): the switch then carries a handoff brief. */
  const carryTranscript = async (fromId: string, from: OrchestratorBackend, to: OrchestratorBackend,
    cwds: { from: string; to: string }, project: ProjectProfile, title: string): Promise<string | null> => {
    if (demo !== null) return null;
    const a = loginHome(from), b = loginHome(to);
    if (!a || !b || a.provider !== b.provider) return null;
    const real = (p: string) => fs.realpath(p).catch(() => p);
    if (await real(a.home) === await real(b.home)) return null;
    const id = fromId.startsWith('acp:') ? all.acp.sessionOf(fromId.slice('acp:'.length)) : fromId.startsWith(CODEX_PREFIX) ? fromId.slice(CODEX_PREFIX.length) : fromId;
    if (!id) return null;
    const native = all[b.provider];
    if (to.agent ? all.acp.holds(to.agent, id) : native.owned().has(id) || native.releasing().has(id)) return null;
    const copied = await (b.provider === 'claude' ? copyClaudeSession : copyCodexThread)({ fromHome: a.home, toHome: b.home, id, fromCwd: cwds.from, toCwd: cwds.to });
    if (!copied.copied) return null;
    const { model, effort } = await coordinatorModel(b.provider, undefined, to.agent, to.connection);
    if (to.agent) {
      try { return acpCardId(await all.acp.adopt({ agent: to.agent, sessionId: id, cwd: cwds.to, title, model, effort }, project)); }
      catch (err) { if (err instanceof ConversationLive) return null; throw err; }
    }
    const cardId = b.provider === 'codex' ? CODEX_PREFIX + id : id;
    const at = Date.now();
    running?.started?.({ id: cardId, provider: b.provider, cwd: cwds.to, title, text: '', at });
    await sessions.recordStarted({ id: cardId, provider: b.provider, cwd: cwds.to, startedAt: at }).catch(logSaveError);
    await sessions.setSettings(cardId, { model, effort }).catch(logSaveError);
    return cardId;
  };

  /** What the owner calls a backend in the chat ("Codex subscription", "Claude · Work"). */
  const backendName = async (b: OrchestratorBackend) => b.agent
    ? (await profileBackends().catch(() => [])).find(p => p.agent === b.agent)?.account ?? settings.get().acpAgents.find(a => a.id === b.agent)?.name ?? b.agent
    : AGENT_CONNECTIONS[b.connection];

  /** Switch subscription: an orchestrator (the canvas agent, or a project's) goes on on another
      login. Its transcript moves when the provider allows (carryTranscript); otherwise a handoff
      brief starts it there. The conversation it left stays readable. It never runs a turn the
      owner did not ask for, except the brief's one-line acknowledgement or, after a limit, the
      cut-off turn going on. */
  const switchOrchestrator = async (fromId: string, targetKey: string, resume: boolean): Promise<string> => {
    const to = parseBackendKey(targetKey);
    if (!to) throw new Error('Choose a subscription.');
    const role = sessions.role(fromId);
    if (role && !primaryOrchestrator(role)) throw new Error('Open the project\'s orchestrator to move it to another subscription.');
    const canvasKey = role ? undefined : Object.entries(sessions.globeChats()).find(([, id]) => id === fromId)?.[0];
    const from: OrchestratorBackend | null = role ? { connection: role.connection, ...(role.agent && { agent: role.agent }) } : parseBackendKey(canvasKey);
    if (!from) throw new Error('Only an orchestrator can move to another subscription.');
    if (sameBackend(from, to)) return fromId;
    if (!to.agent && settings.get().hiddenBackends?.includes(to.connection)) throw new Error('Choose an enabled connection.');
    if (to.agent) await profileStatus(to.agent);
    else { const { reason } = await agentStatus(to.connection); if (reason) throw new Error(reason); }
    const move = async () => {
      if (runsTurn(fromId)) throw new Error('Wait for the current turn to finish, or stop it, then switch.');
      const snapshotState = await chats.withChat(fromId, async ({ items, plan, hasOlder, cwd }) =>
        ({ items, plan, hasOlder, cwd }));
      const view = source.agentView?.(fromId) ?? cardOf(source.snapshot(), fromId);
      const cut = view && isInterrupted(view) ? view.interruption : undefined;
      const carryOn = resume && !!cut;
      const [fromName, toName] = await Promise.all([backendName(from), backendName(to)]);
      const folderOf = (b: OrchestratorBackend) => role ? role.folder : b.agent ? profileDirectory(agentCwd, b.agent) : agentDirectory(agentCwd, b.connection);
      const cwds = { from: snapshotState.cwd || folderOf(from), to: folderOf(to) };
      if (!role && demo === null) await fs.mkdir(cwds.to, { recursive: true, mode: 0o700 });
      const project = role ? projectProfile({ folder: role.folder, connection: to.connection }, actions) : canvasProfile(to.connection);
      const title = role ? `Project orchestrator · ${path.basename(role.folder) || role.folder}` : 'Canvas agent';
      const record = async (toId: string, carried: 'transcript' | 'brief') => {
        if (role) await sessions.moveProject(fromId, { id: toId, connection: to.connection, ...(to.agent && { agent: to.agent }) });
        else {
          agentIds.add(toId);
          await sessions.dropGlobeChat(canvasKey!);
          await sessions.recordGlobeChat(backendKey(to), toId);
          await settings.update({ agentConnection: to.connection, agentProfile: to.agent ?? null });
        }
        await sessions.recordSwitch({ slot: role ? role.folder : 'canvas', from: fromId, to: toId, at: Date.now(), fromName, toName, carried });
      };
      const moved = await carryTranscript(fromId, from, to, cwds, project, title);
      if (moved) {
        await record(moved, 'transcript');
        if (carryOn) await sendToChat(moved, continuePrompt(cut!), []);
        return moved;
      }
      const text = switchBrief({ state: snapshotState, fromName, toName, resume: carryOn });
      const started = role ? await startProjectChat(role.folder, to, text) : await startCanvasChat(to, { text, images: [] });
      await record(started, 'brief');
      return started;
    };
    const id = await (role ? handoffs.dispatch(role.folder, move) : backendChats.exclusive([canvasKey!, backendKey(to)], move));
    win?.webContents.send(CHANNELS.onSnapshot, snapshot());
    return id;
  };

  /** What both switch menus and the project menu read of the logins: read once per menu, through
      the cache Account and the rail use. */
  const backendSource = () => {
    const view = accountReader.read('due', () => {});
    const login = async (p: Provider) => (await view)[p];
    return {
      view,
      connectionReason: async (c: AgentConnection) => (await agentStatus(c, usesAgentKey(c) ? undefined : await login(providerOf(c)))).reason,
      // A login that could not be read stays, with its reason; a removed key or a signed-out login goes.
      connected: async (c: AgentConnection) => {
        if (usesAgentKey(c)) return hasKey(providerOf(c));
        const account = await login(providerOf(c));
        return !!account.unavailable || subscriptionReady(account);
      },
      profiles: () => profileBackends(view),
      account: async (c: AgentConnection) => {
        if (usesAgentKey(c)) return undefined;
        const a = await login(providerOf(c));
        return a.signedIn && a.email ? `${providerOf(c) === 'claude' ? 'Claude' : 'Codex'} · ${a.email}` : undefined;
      },
      hidden: settings.get().hiddenBackends,
      login,
    };
  };

  delegateTask = async (req, from: BriefFrom | null = 'agent') => {
    if (policyOn && (req.provider === 'claude' || req.provider === 'codex') && (req.model !== null || req.effort != null)) {
      await resolved(req.provider, req.model, req.effort ?? null);
    }
    const preferences = Object.entries({ provider: req.provider, model: req.model, effort: req.effort, mode: req.mode, safety: req.safety }).filter(([,v]) => v);
    const brief = preferences.length ? req.text + '\n\nRequested worker settings: ' + preferences.map(([k,v]) => k + '=' + v).join(', ') : req.text;
    return delegate(req.cwd, brief, [], req.attachments, undefined, from ?? undefined);
  };

  const localWorker = (id: string) => !isCoordinator(id) && (sessions.startedIn(id) !== undefined || all.claude.owned().has(id)) &&
    !all.claude.shared?.().has(id) && !workflowsMain?.runner.runs().some(w => w.steps.some(s => s.sessionId === id && (w.stopped || s.skipped || s.finished)));
  const takeover = new WorkerTakeovers({
    store, card: id => cardOf(source.snapshot(), id), locallyControlled: localWorker,
    busy: id => all.claude.busy().some(b => b.sessionId === id),
    read: id => chats.withChat(id, async state => {
      const saved = sessions.settings(id);
      return { ...state, safety: saved.safety ?? state.safety, mode: saved.mode ?? state.mode };
    }),
    original: id => all.claude.originalRequest?.(id) ?? Promise.resolve(null),
    available: async cwd => {
      await checkStart(cwd, all.codex, demo !== null ? demoFolderKind : folderKind);
      if (!all.codex.acceptedSubmission) throw new Error('This Codex provider cannot confirm a replacement.');
      const account = await all.codex.account();
      if (!account.signedIn) throw new Error(account.note || 'Sign in to Codex to continue.');
      if (policyOn) await resolved('codex', null, null);
    },
    persistSettings: async (id, t) => {
      await sessions.recordStarted({ id, provider: 'codex', cwd: t.cwd, startedAt: Date.now() });
      await sessions.setSettings(id, { safety: t.safety, mode: t.mode, chatKind: t.chatKind });
    },
    accepted: (id, key) => all.codex.acceptedSubmission?.(id.slice(CODEX_PREFIX.length), key) ?? Promise.resolve(false),
  });
  store.onChange(() => takeover.recover());
  source.onChange(() => takeover.recover());
  takeover.recover();

  const messageCard = (id: string) => cardOf(source.snapshot(), id) ?? source.agentView?.(id);
  const messages = chatMessages(chats, messageCard, store, attachmentStore, id => awaitingAccess(access.current(id)));
  const checkOwnerMessage = async (cardId: string, text: string) => {
    const pick = sessions.role(cardId) && requestedWorker(text);
    if (pick) {
      if (chats.state(cardId)?.owner === 'elsewhere' || runsTurn(cardId)) throw new Error('Send this assignment from an idle project chat on this canvas.');
      await checkWorker(pick.provider);
      await coordinatorModel(pick.provider, profileId(pick));
    }
    await checkConversation(cardId);
  };
  const recordOwnerMessage = (cardId: string, sent: { text: string; at: number }, noteId?: string) => {
    shareSource(cardId, noteId);
    if (agentIds.has(cardId) || isAgentDirectory(agentCwd, chats.state(cardId)?.cwd ?? '')
        || source.snapshot().agentThreads?.some(thread => thread.id === cardId)) {
      const item = chats.state(cardId)?.items.findLast(i => i.kind === 'user' && i.text === sent.text && i.at >= sent.at);
      requests.add(cardId, sent.text, item?.at ?? sent.at, item?.id);
      win?.webContents.send(CHANNELS.onSnapshot, snapshot());
    }
  };

  // Once the provider accepted the message, bookkeeping failures must never offer a second send.
  const ownerSent = (...args: Parameters<typeof recordOwnerMessage>) => {
    try { recordOwnerMessage(...args); } catch (err) { logSaveError(err); }
  };

  scheduler = new RunScheduler({
    store,
    linkedPlans: () => ({ plans: automatedPlans(), workerAssignments: results?.assignments(), appVersion }),
    retain: run => run.updateReview?.installed === (demoUpdate ? DEMO_NOTES.installed : app.getVersion()),
    onStarted: (run, at, wait) => {
      if (run.after.length) reports?.linked(at - run.createdAt, wait);
    },
    sessions: () => {
      const cards = source.snapshot().sessions;
      // Canvas-agent conversations live outside the board's session list.
      const extra = new Map<string, SessionView>();
      for (const r of store.runs()) {
        const target = r.target;
        if ((!r.composer && !isProjectRequest(r)) || target.kind !== 'session' || cards.some(c => c.id === target.id)) continue;
        const view = messageCard(target.id);
        if (view) extra.set(view.id, view);
      }
      return extra.size ? [...cards, ...extra.values()] : cards;
    },
    folders: () => [...Object.keys(sessions.projectChats()), ...source.snapshot().layout.zones.flatMap(z => z.path ? [z.path] : [])],
    orchestrator: cwd => sessions.project(cwd)?.id ?? null,
    // A workflow step's prompt is filled when it is sent, with the answers of the steps before it.
    compose: run => workflowsMain?.runner.compose(run) ?? null,
    cancelled: run => workflowsMain?.runner.cancelled(run) ?? false,
    launch: async (run, text, steer) => {
      if (quitFlow.phase !== 'idle') throw new NotYet('Agent Canvas is quitting');
      if (isProjectRequest(run)) {
        if (!relay) throw new NotYet('Restoring project requests.');
        if (steer) throw new Error('Project requests cannot be steered.');
        return relay.launch(run, (id, prompt, guard) => commands.sendToChat(id, prompt, [], true, checkConversation, guard));
      }
      const t = run.target;
      // Carry the run identity through a reused coordinator or session even
      // after the run store retires the dispatch. No extra result delivery.
      if (run.by === 'agent' && (t.kind === 'handoff' || t.kind === 'session') &&
          plans?.all().some(p => p.steps.some(s => s.queue?.id === run.id))) text = markSubmission(text, run.id);
      if (t.kind === 'handoff') {
        return delegateTask!({ ...t, text, attachments: run.attachments }, run.by === 'owner' ? null : run.by);
      }
      if (t.kind === 'new') {
        if (run.updateReview) {
          await appUpdate.check();
          const state = appUpdate.state;
          const unowned = reviewFiles(state, source.snapshot().sessions);
          const remaining = run.updateReview.files.filter(file => unowned.includes(file));
          if (!state.notes?.next || run.updateReview.installed !== state.notes.installed || state.roots?.[0] !== t.cwd ||
              !remaining.length) throw new Error(state.checkError ?? 'The assigned files no longer need review.');
          text = reviewPrompt(state.notes.next, remaining);
        }
        const transfer = store.takeovers().find(op => op.run === run.id);
        if (transfer) return takeover.launch(transfer, run, text, start);
        if (run.by === 'orchestrator' && t.provider !== 'acp') await checkWorker(t.provider);
        // What an agent queued shows in the worker's chat as its delegated brief (shared/brief.ts).
        const brief = run.by === 'owner' ? text : markBrief(text, { from: run.by, title: t.title ?? undefined });
        const message = await workerMessage(t.provider, run.workflow ? markSubmission(brief, run.id) : brief, run.attachments ?? []);
        // A run the owner queued keeps the level they picked; one an agent queued is capped again here.
        const send = (text: string) => start(validate.newSession({ ...t, ...message, text }), { title: t.title ?? undefined, chatKind: t.chatKind, by: actorOfRun(run.by) });
        return run.returnTo && run.by === 'orchestrator' ? results!.deliver(run.returnTo, null, message.text, send, run.id, undefined, { after: run.after, mode: run.mode }, run.operation) : send(message.text);
      }
      const card = run.composer ? messageCard(t.id) : source.snapshot().sessions.find(s => s.id === t.id);
      if (!card) throw new NotYet('The session is unavailable');
      const brief = run.by === 'owner' ? text : markBrief(text, { from: run.by });
      const message = await workerMessage(card.provider, run.workflow ? markSubmission(brief, run.id) : brief, run.attachments ?? []);
      const guard = steer ?? (run.message ? messages.guard(card.id, 'followUp') : undefined);
      const send = async (text: string) => {
        if (run.composer) {
          if (card.provider !== run.composer.provider) throw new Error('The provider changed. Review this queued message.');
          text = composerMessage(run.composer, text);
          const noteId = attachedId(run.composer.noteId, text);
          if (noteId && !isCoordinator(card.id)) throw new Error('Choose an orchestrator for this note.');
          if (noteId) text = attachmentInstructions(text, run.attachments ?? []);
          const at = Date.now();
          const body = text;
          await commands.sendToChat(card.id, body, message.images, !steer, id => checkOwnerMessage(id, body), guard);
          ownerSent(card.id, { text, at }, noteId);
        } else {
          await commands.sendToChat(card.id, text, message.images, !steer, checkConversation, guard);
        }
        return card.id;
      };
      if (run.returnTo && run.by === 'orchestrator') await results!.deliver(run.returnTo, card.id, message.text, send, run.id, undefined, { after: run.after, mode: run.mode }, run.operation);
      else await send(message.text);
      if (t.chatKind) await sessions.setSettings(card.id, { chatKind: t.chatKind }).catch(logSaveError);
      return card.id;
    },
  });
  // A card's thinking level, when the provider's own record has none: what it was started or set to here.
  const withEffort = (list: SessionView[]): SessionView[] => list.map((v) => {
    v = takeover.decorate(v);
    const saved = sessions.settings(v.id);
    // The card's level: the one picked, else the one its saved mode stands for (Bypass and Full
    // access are Turbo, unless Full access is just the owner's Codex config, once that is known).
    const own = v.provider === 'codex' ? codexMode(v.id) : null;
    const safety = isCoordinator(v.id) ? undefined : saved.safety ?? (v.provider === 'codex' && own === null ? undefined : levelOf(v.provider, saved, own));
    if (saved.chatKind) v = { ...v, chatKind: saved.chatKind };
    const next = safety !== undefined && safety !== 'auto' ? { ...v, safety } : v;
    return withSavedEffort(next, saved);
  });
  if (demo === null) {
    const refreshNames = () => {
      void zoneNames.update(source.snapshot(), Object.keys(sessions.projectChats())).then(changed => {
        if (changed) queueSnapshotPush();
      });
    };
    source.onChange(refreshNames);
    refreshNames();
  }
  const snapshot = () => {
    const s = source.snapshot();
    const busyByEngine = new Map<ChatEngine, Map<string, string>>();
    const agentRequests = requests.views(id => {
      const provider = id.startsWith(CODEX_PREFIX) ? 'codex' : isAcpCardId(id) ? 'acp' : 'claude';
      const engine: ChatEngine = all[provider];
      const engineId = provider === 'claude' ? id : id.slice(provider === 'codex' ? CODEX_PREFIX.length : ACP_PREFIX.length);
      let busy = busyByEngine.get(engine);
      if (!busy) {
        busy = new Map(engine.busy().map(b => [b.sessionId, b.reason]));
        busyByEngine.set(engine, busy);
      }
      const reason = busy.get(engineId);
      if (reason) return reason === 'turn' ? 'working' : 'waiting';
      const view = cardOf(s, id);
      if (engine.interruptions?.has(engineId) || view?.need === 'interrupted' || (view?.state === 'idle' && view.rawStatus === 'interrupted')) return 'interrupted';
      if (view?.owner === 'elsewhere') {
        if (view.state === 'working') return 'working';
        if (view.state === 'needs_you' && view.need !== 'reply') return 'waiting';
      }
      return 'done';
    }, id => store.run(id));
    const globeChats: NonNullable<Snapshot['globeChats']> = {};
    // The built-in connections, then the named profiles the agent has a conversation on.
    const keys = [...connections, ...Object.keys(sessions.globeChats()).filter(k => parseBackendKey(k)?.agent)];
    for (const key of keys) {
      const backend = parseBackendKey(key)!;
      const saved = sessions.globeChat(key);
      const latest = s.agentThreads?.find(t => t.connection === key);
      const id = backendChats.current(key, s.agentThreads);
      if (!id) continue;
      // Adopt the newest pre-picker thread once. Its transcript stays at its original provider ID.
      if (!saved) void sessions.recordGlobeChat(key, id).catch(logSaveError);
      const provider = providerOf(backend.connection);
      const engine: ChatEngine = backend.agent ? all.acp : all[provider];
      if (!busyByEngine.has(engine)) busyByEngine.set(engine, new Map(engine.busy().map(b => [b.sessionId, b.reason])));
      const engineId = backend.agent ? id.slice('acp:'.length) : provider === 'codex' ? id.slice(CODEX_PREFIX.length) : id;
      const busy = busyByEngine.get(engine)?.get(engineId);
      const view = source.agentView?.(id);
      globeChats[key] = { id, state: busy === 'turn' ? 'working' : view?.state ?? (id === latest?.id ? latest?.state : undefined), need: view?.need };
    }
    const selected = globeChats[backendKey(canvasBackend())];
    const agent = selected ? source.agentView?.(selected.id) ?? (s.agent?.id === selected.id ? s.agent : null) : null;
    return { ...s, sequence: ++snapshotSequence, launching: starts.snapshot(() => store.runs()), layout: zoneNames.display(s.layout), agent, globeChats, agentRequests, operationRequests: operations?.views(), scriptWorkflows: operations?.workflows.views(), workerAssignments: results?.assignments().map(a => a.working ? { ...a, activity: operations?.step(a.worker, a.attemptId ?? a.id) } : a), sessions: withEffort(s.sessions), projectChats: sessions.projectChats(), projectConversations: sessions.conversations(), orchestratorSwitches: sessions.switches().slice(0, 50), runs: runs.views(), maxRunning: store.maxRunning(), openThreads: threads?.list() ?? [], plans: boardPlans(), ...(appVersion ? { appVersion } : {}) };
  };
  readSnapshot = snapshot;
  // The project explorer reads only the folders the canvas shows. The demo's folders are
  // invented; AGENT_CANVAS_DEMO_FILES (the e2e test's) stands in for every one of them.
  const demoFiles = demo !== null ? process.env.AGENT_CANVAS_DEMO_FILES : undefined;
  const projectOptions = { roots: () => canvasRoots(source.snapshot()), onDisk: demoFiles ? () => demoFiles : undefined };
  const projectFiles = createProjectFiles(projectOptions);
  designRoots = () => [...projectOptions.roots(), ...Object.keys(sessions.projectChats())];
  const boards = mindBoards = createMindBoards({
    ...projectOptions, roots: designRoots,
    dataDir: path.join(boardsHome, 'mind-boards'), artifact: sources.artifact, attachment: sources.attachment,
    fetchFile: (url, init) => net.fetch(url, init),
    onChange: change => { if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.onMindBoard, change); },
    pick: async () => {
      if (!win || win.isDestroyed()) throw new Error('Open the canvas to choose media.');
      const picked = await dialog.showOpenDialog(win, { title: 'Add images or videos', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Images and videos', extensions: Object.keys(mediaTypes) }] });
      return picked.canceled ? [] : picked.filePaths;
    },
  });
  actions.mindBoards = boards;
  actions.boardArtifacts = sources.list;
  const runsOnBoard = projectRuns = new ProjectRuns(projectOptions, new Terminals({ env: () => childEnv(process.env, acpPath) }),
    (root, state) => { if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.onProjectRun + ':' + root, state); });
  const projectGit = createProjectGit(projectOptions);
  const claudeCli = unpackedPath(bundledExecutable());
  const signOut = accountProfiles && claudeCli ? claudeSignOut({
    agents: accountProfiles.agents, executable: claudeCli, env: { ...childEnv(process.env, acpPath), HOME: os.homedir() },
    reserve: async (native, matches) => {
      if (native && source.snapshot().sessions.some(s => s.provider === 'claude' && s.owner === 'elsewhere' &&
        (s.state === 'working' || s.state === 'needs_you'))) {
        throw new Error('A Claude turn outside Canvas may be using the native login. Let it finish before signing out.');
      }
      const releaseAdapters = await all.acp.reserveLogins(matches);
      try {
        if (native && !(all.claude instanceof ClaudeEngine)) throw new Error('Cannot verify the native Claude connection.');
        const releaseNative = native ? (all.claude as ClaudeEngine).reserveLogin() : undefined;
        return () => { releaseNative?.(); releaseAdapters(); };
      } catch (err) { releaseAdapters(); throw err; }
    },
  }) : null;
  const profilesRoot = path.join(dataPaths().dataHome, 'profiles');
  /** A named profile the app made goes with its sign-out: its adapter leaves Settings → Agents. */
  const forgetProfile = async (provider: Provider, profile: unknown) => {
    if (typeof profile !== 'string') return;
    const keep = await forgetAppProfile(provider, profile, settings.get().acpAgents, profilesRoot);
    if (keep) await settings.update({ acpAgents: keep });
  };
  const signOutOfCodex = accountProfiles && all.codex instanceof CodexEngine ? codexSignOut({
    agents: accountProfiles.agents,
    native: all.codex,
    profile: directory => new CodexEngine({ codexPath: null, resolveCodexPath: () => findCodex(), env: { ...childEnv(process.env, acpPath), CODEX_HOME: directory } }),
  }) : null;
  const runtimeEnv = childEnv(process.env, acpPath);
  for (const key of ['CLAUDE_CONFIG_DIR', 'DISABLE_UPDATES', 'DISABLE_AUTOUPDATER', 'NPM_CONFIG_TAG', 'npm_config_tag', 'NPM_CONFIG_USERCONFIG', 'npm_config_userconfig']) {
    if (process.env[key]) runtimeEnv[key] = process.env[key]!;
  }
  const runtimes = nativeRuntimes({
    env: runtimeEnv,
    executable: async (provider, scope) => {
      if (scope === 'terminal') {
        const selected = provider === 'codex' ? (await shellLookup).codex : null;
        return findProgram(selected && path.isAbsolute(selected) ? selected : provider, acpPath);
      }
      if (provider === 'claude') return claudeCli ?? bundledExecutable();
      return findCodex({ loginShell: async () => (await shellLookup).codex, exists: existsSync });
    },
    busy: provider => {
      const adapter = provider === 'codex' ? 'codex-acp' : 'claude-agent-acp';
      if (all[provider].busy().length || all.acp.busy().some(b =>
        path.basename(all.acp.agentFor(b.sessionId)?.command ?? '') === adapter)) return true;
      return source.snapshot().sessions.some(s => s.provider === provider &&
        (s.state === 'working' || (s.state === 'needs_you' && !(provider === 'codex' && s.rawStatus === 'completed') &&
          (s.need === 'terminal' || s.need === 'permission' || (s.need === 'question' && !s.askedInAnswer)))));
    },
    openChatGPT: appPath => shell.openPath(appPath),
    canvasRelease: async () => {
      if (!app.isPackaged || !buildInfo?.stamp || !updateScript || !existsSync(updateScript)) throw new Error('This build has no Agent canvas updater.');
      if (appUpdate.state.status === 'updating') throw new Error('An Agent canvas update is in progress.');
      return checkoutRelease(buildInfo.root, { version: app.getVersion(), releaseBuild: buildInfo.releaseBuild });
    },
    canvasUpdates: async target => {
      if (!app.isPackaged || !buildInfo?.stamp || !updateScript || !existsSync(updateScript)) throw new Error('This build has no Agent canvas updater.');
      await appUpdate.check();
      if (appUpdate.state.status === 'current') throw new Error('The Agent canvas updater did not offer the checked release. Check again.');
      if (appUpdate.state.status === 'updating') return 'An Agent canvas update is in progress.';
      if (appUpdate.state.notes?.next !== target) throw new Error('The Agent canvas release changed. Review the refreshed version.');
      appUpdate.update();
      return 'Agent canvas update started. Follow its progress in the update panel.';
    },
  });
  const handlers: Omit<InvokeHandlers, keyof ReturnType<typeof wireSchedules>['handlers']> = {
    onSnapshot: snapshot,
    runOp: async value => {
      const op = validate.runOp(value);
      if (op.type === 'link') {
        const error = checkUpstreams(snapshot(), [...op.from, op.to]);
        if (error) throw new Error(error);
      }
      store.apply(op, 'owner');
      await store.flush();
    },
    threadOp: async value => {
      threads?.apply(validate.threadOp(value));
      await threads?.flush();
    },
    permissions: () => permissionsNow(),
    onAppUpdate: () => appUpdate.state,
    updateApp: async (...args) => {
      const action = args[0] ?? 'start';
      if (args.length > 1 || !['review', 'check', 'start', 'install-now', 'cancel', 'queue', 'unqueue'].includes(action as string)) throw new Error('Not an update action');
      if (action === 'check') return appUpdate.check();
      if (action === 'review') return assignUpdateReview(store, () => appUpdate.check(), () => appUpdate.state,
        () => source.snapshot().sessions, async cwd => {
          const backend = canvasBackend();
          const provider = backend.agent ? 'acp' : providerOf(backend.connection);
          const worker: Extract<RunTarget, { kind: 'new' }> = { kind: 'new', cwd, provider, model: null, effort: null, mode: null, safety: 'strict',
            title: 'Review app update files', ...(backend.agent && { agent: backend.agent }) };
          await checkStart(cwd, all[provider], demo !== null ? demoFolderKind : folderKind);
          const loginBinding = await checkLogin(worker);
          return { ...worker, ...(loginBinding && { loginBinding }) };
        });
      if (action === 'install-now') appUpdate.installNow();
      else if (action === 'cancel') appUpdate.cancel();
      else if (action === 'queue') appUpdate.queue();
      else if (action === 'unqueue') appUpdate.unqueue();
      else {
        if (appUpdate.state.status === 'current') throw new Error('No update is available');
        await appUpdate.follow();
        await appUpdate.check();
        if (appUpdate.state.status !== 'updating') appUpdate.update();
      }
    },
    askPermission: async (value) => {
      const kind = validate.permissionKind(value);
      const before = await permissionsNow();
      // macOS asks about notifications on the first one an app posts; once answered (or when this
      // build cannot post them) the switch is only in System Settings.
      if (kind === 'microphone') {
        if (demoPermissions) { if (demoPermissions.microphone === 'not-asked') demoPermissions.microphone = 'granted'; }
        else await askMic();
      }
      else if (kind === 'notifications' && before.notifications === 'not-asked') await testNotification();
      else if (demo === null) await shell.openExternal(settingsPane(await bundleId));
      return permissionsNow();
    },
    layoutOp: (op) => { source.applyLayout(zoneNames.forSave(validate.layoutOp(op))); },
    reviewPlanStep: async value => {
      await checks.change(validate.reviewPlanStep(value), snapshot, review => {
        const active = chats.state(review.worker);
        return runsTurn(review.worker) || !!active && (hasPendingAsk(active) ||
          active.items.length > 0 && !matchesReview(review, active.items));
      });
      queueSnapshotPush();
    },
    markSeen: (ids) => { source.markSeen(validate.markSeen(ids)); },
    ...takeover.handlers(),
    dismissInterruption: (id, undo) => { source.dismissInterruption(validate.sessionId(id), undo === true); },
    openChat: id => commands.open(validate.sessionId(id)),
    loadOlder: (id) => { const t = target(id); return t.engine.loadOlder(t.engineId); },
    messageAction: value => {
      const op = value as import('../shared/runs.ts').MessageAction;
      const id = validate.sessionId(op.session);
      if (typeof op.id !== 'string' || !Number.isSafeInteger(op.version)) throw new Error('Invalid queued message.');
      if (op.action !== 'steer') return store.changeMessage(op);
      if (!scheduler) throw new Error('The queue is unavailable.');
      return scheduler.steer(op, messages.guard(id, 'steer'));
    },
    send: async (id, text, images, sourceNote, delivery) => {
      const cardId = validate.sessionId(id);
      const message = validate.message(text, images);
      const noteId = attachedId(sourceNote, message.text);
      if (noteId && !isCoordinator(cardId)) throw new Error('Choose an orchestrator for this note.');
      const resumeAt = delivery && typeof delivery === 'object' && 'continueAt' in delivery ? delivery.continueAt : undefined;
      if (delivery !== undefined && delivery !== 'steer' && delivery !== 'queue' && !Number.isFinite(resumeAt)) throw new Error('Invalid delivery choice.');
      if (!chats.state(cardId) && !messageCard(cardId)) throw new Error('This chat is no longer available.');
      const note = noteId && source.snapshot().layout.notes?.find(n => n.id === noteId);
      const enqueue = () => messages.queue(cardId, message, noteId, note ? withNote('', note) : undefined);
      if (delivery === 'queue') return enqueue();
      // Capture the clicked turn before withChat can yield to a completion or a new turn.
      const steer = delivery === 'steer' ? messages.guard(cardId, 'steer') : undefined;
      return chats.withChat(cardId, async state => {
        if (resumeAt !== undefined) {
          const check = () => {
            const cut = messageCard(cardId)?.interruption;
            if (!cut || cut.at !== resumeAt || message.text !== continuePrompt(cut) || noteId || message.images.length)
              throw new Error('This interruption is no longer current.');
          };
          check();
          const guard = messages.guard(cardId, 'send');
          const send = async (body: string) => {
            const sent = await commands.sendOwner(cardId, async () => {
              check();
              await checkOwnerMessage(cardId, message.text);
              return { text: body, images: [] };
            }, destination => { check(); guard(destination); });
            ownerSent(cardId, sent);
            return cardId;
          };
          // Never turn a stale second click into a queued follow-up.
          if (results) await results.resume(cardId, state, message.text, send);
          else await send(message.text);
          return;
        }
        const active = state.owner !== 'elsewhere' && state.turn === 'running';
        const guard = steer ?? messages.guard(cardId, active ? 'steer' : 'send');
        try {
          const sent = await commands.sendOwner(cardId, async () => {
            await checkOwnerMessage(cardId, message.text);
            return ownerAttachments(message, noteId);
          }, guard);
          ownerSent(cardId, sent, noteId);
          return;
        } catch (err) {
          if (!(err instanceof NotYet)) throw err;
          await enqueue();
        }
      });
    },
    interrupt: (id) => { const t = target(id); return t.engine.interrupt(t.engineId); },
    answerApproval: (id, approvalId, answer) => {
      const t = target(id);
      return t.engine.answerApproval(t.engineId, validate.choice(approvalId), validate.approvalAnswer(answer));
    },
    answerQuestion: (id, questionId, answers) => {
      const t = target(id);
      return t.engine.answerQuestion(t.engineId, validate.choice(questionId), validate.answers(answers));
    },
    setModel: (id, model) => commands.setModel(validate.sessionId(id), validate.choice(model)),
    setMode: (id, mode) => commands.setMode(validate.sessionId(id), validate.choice(mode)),
    // Only the owner's click can raise a level.
    onAccessRequest: id => access.current(validate.sessionId(id)),
    decideAccess: (id, request, decision) => access.decide(validate.sessionId(id), validate.choice(request), decision),
    setSafety: async (id, level) => { await commands.setSafety(validate.sessionId(id), validate.safetyLevel(level), 'owner'); },
    moveHere: (id) => { const t = target(id); return t.engine.moveHere(t.engineId); },
    projectChat: async cwd => {
      const path = validate.filePath(cwd);
      const [folder] = await actions.folders(path);
      return folder ? sessions.project(folder)?.id ?? null : null;
    },
    existingFolders: async value => {
      const paths = validate.folderPaths(value);
      const kind = demo !== null ? demoFolderKind : folderKind;
      const kinds = await Promise.all(paths.map(p => kind(p)));
      return paths.filter((_, i) => kinds[i] === 'dir');
    },
    projectChoices: async (id, kind) => {
      const origin = sessions.role(validate.sessionId(id));
      if (!origin || (kind !== 'worker' && kind !== 'coordinator')) throw new Error('Choose a project orchestrator.');
      // Every login is read once for the whole menu, through the cache Account and the rail use, so
      // the menu agrees with them and opening it never starts a fresh CLI login read per row.
      const { view: _view, login, ...backends } = backendSource();
      return projectChoices(kind, { options: (provider, agent, key) => agent ? optionsFor('acp', agent) : optionsFor(provider, undefined, key), workerReason: async p => workerReason(p, await login(p)), ...backends,
        saved: sessions.conversations().filter(c => c.folder === origin.folder), current: origin.id, profile: savedProfile });
    },
    projectTask: async (cwd, text, images, profile, sourceNote, connection, agent) => {
      if (connection !== undefined && !isAgentConnection(connection)) throw new Error('Choose a project connection.');
      if (agent !== undefined && (typeof agent !== 'string' || connection === undefined || usesAgentKey(connection))) throw new Error('Choose a subscription profile.');
      const m = validate.agentMessage(text, images);
      const noteId = attachedId(sourceNote, m.text);
      const id = await delegate(validate.filePath(cwd), m.text, m.images, [], profile === undefined ? undefined : validate.choice(profile), undefined, connection, agent);
      shareSource(id, noteId);
      return id;
    },
    cancelStart: async key => starts.cancel(key),
    newSession: (value, after, key) => starts.submit(key, async hooks => {
      const req = validate.newSession(value);
      if (after === undefined) return start(req, { by: 'owner', checkLogin: true, ...hooks });
      const upstream = validate.sessionId(after);
      await checkStart(req.cwd, all[req.provider], demo !== null ? demoFolderKind : folderKind);
      await actions.validateWorkerProfile?.(req);
      const error = checkUpstreams(snapshot(), [upstream]);
      if (error) throw new Error(error);
      const loginBinding = await checkLogin(req);
      const { text, images, ...settings } = req;
      const attachments = await attachmentStore.keepImages(images);
      hooks.beforeLaunch();
      const run = store.queue({ ...(typeof key === 'string' && { requestKey: key }), target: { kind: 'new', ...settings, ...(loginBinding && { loginBinding }), title: null }, after: [upstream],
        prompt: text, attachments, by: 'owner' });
      await store.flush();
      return planId(run.id);
    }).finally(queueSnapshotPush),
    agentInfo: async (...args) => {
      validate.noArgs(args);
      const backend = canvasBackend();
      const reason = backend.agent
        ? await profileStatus(backend.agent).then(() => null, (err: unknown) => (err instanceof Error ? err.message : String(err)))
        : (await agentStatus(backend.connection)).reason;
      return { connection: backend.connection, ...(backend.agent && { agent: backend.agent }), available: reason === null, reason };
    },
    orchestratorBackends: async (...args) => {
      validate.noArgs(args);
      const { view: _view, login: _login, ...backends } = backendSource();
      return backendChoices(backends);
    },
    switchOrchestrator: async (id, backend, resume) => {
      if (typeof backend !== 'string' || typeof resume !== 'boolean') throw new Error('Choose a subscription.');
      return switchOrchestrator(validate.sessionId(id), backend, resume);
    },
    startAgent: async (text, images, profile, requested, sourceNote) => {
      const message = validate.agentMessage(text, images);
      const noteId = attachedId(sourceNote, message.text);
      const m = await ownerAttachments(message, noteId);
      const backend = requested === undefined ? canvasBackend() : parseBackendKey(requested);
      if (!backend || (!backend.agent && settings.get().hiddenBackends?.includes(backend.connection))) throw new Error('Choose an enabled canvas backend.');
      if (backend.agent) await profileStatus(backend.agent);
      else { const { reason } = await agentStatus(backend.connection); if (reason) throw new Error(reason); }
      const choice = profile === undefined ? undefined : validate.choice(profile);
      const at = Date.now();
      const id = await backendChats.send(backendKey(backend), () => source.snapshot().agentThreads ?? [],
        () => startCanvasChat(backend, m, choice), id => control.send(id, m.text, m.images));
      shareSource(id, noteId);
      requests.add(id, m.text, at);
      win?.webContents.send(CHANNELS.onSnapshot, snapshot());
      return id;
    },
    // Each provider on its own: one that fails or hangs gets a signed-out panel saying why.
    accounts: (request) => {
      if (request === undefined) return gatherAccounts(all, undefined, accountProfiles);
      const r = request as Partial<import('../shared/account.ts').AccountReadRequest> | null;
      if (!r || typeof r.id !== 'string' || r.id.length > 64 ||
        !(r.mode === 'manual' || r.mode === 'due' || r.mode === 'claude' || r.mode === 'codex')) throw new Error('Invalid account read.');
      const id = r.id;
      return accountReader.read(r.mode, account => accountsChanged({ id, account }));
    },
    nativeRuntimes: () => demo === null ? runtimes.list() : [],
    updateRuntime: (provider, scope, expected, manager, target) => {
      if (demo !== null || (scope !== 'canvas' && scope !== 'terminal') || typeof expected !== 'string' || typeof manager !== 'string' || (target !== null && typeof target !== 'string')) throw new Error('Invalid runtime update.');
      return runtimes.update(validate.provider(provider), scope, expected, manager, target).finally(() => {
        if (provider === 'claude') invalidateAccounts();
      });
    },
    signOutClaude: async (profile, identity) => {
      if (!signOut) throw new Error('The Claude CLI is unavailable.');
      try { await signOut(profile, identity); await forgetProfile('claude', profile); } finally { invalidateAccounts(); }
    },
    signOutCodex: async (profile, identity) => {
      if (!signOutOfCodex) throw new Error('Codex is unavailable.');
      try { await signOutOfCodex(profile, identity); await forgetProfile('codex', profile); } finally { invalidateAccounts(); }
    },
    connectSubscription: async (provider, name, existing) => {
      if (existing !== undefined && typeof existing !== 'string') throw new Error('Invalid profile.');
      const result = await connectSubscription({
        agents: () => settings.get().acpAgents,
        saveAgents: async acpAgents => { await settings.update({ acpAgents }); },
        profilesRoot, nativeCodexHome: process.env.CODEX_HOME, readProfile: accountProfiles?.read,
        scratch: path.join(app.getPath('temp'), 'agent-canvas-sign-in'), demo: demo !== null,
        executable: async p => p === 'claude' ? claudeCli : findCodex(),
        open: file => shell.openPath(file),
      }, validate.provider(provider), profileName(name), existing);
      invalidateAccounts();
      return result;
    },
    // The owner's saved defaults (Settings) chosen, where the provider still offers them.
    options: async (provider, agent) => {
      const o = validate.options(provider, agent);
      return optionsFor(o.provider, o.agent);
    },
    pickFolder: async (...args) => {
      validate.noArgs(args);
      if (win === null || win.isDestroyed()) return null;
      const result = await dialog.showOpenDialog(win, { title: 'Choose a folder for the new session', properties: ['openDirectory', 'createDirectory'] });
      return validate.pickedFolder(result);
    },
    preview: async (value) => {
      const cmd = validate.preview(value);
      if (preview === null) throw new Error('The window is not open yet');
      switch (cmd.kind) {
        case 'show': return preview.show(cmd.bounds, cmd.clip, cmd.zoom);
        case 'navigate': return preview.navigate(cmd.url, { typed: cmd.typed, fresh: cmd.fresh === true });
        case 'back': return preview.back();
        case 'reload': return preview.reload();
        case 'clear': return preview.clear();
      }
    },
    openExternal: async (url) => { await shell.openExternal(validate.openExternal(url)); },
    // "Open in editor" shows only when some app takes vscode:// links.
    canOpenInEditor: () => app.getApplicationNameForProtocol('vscode://') !== '',
    getSettings: async (refreshModels?: unknown): Promise<AppSettings> => {
      if (policyOn && refreshModels === true) {
        await Promise.allSettled([models.refreshClaude(), providerOptions('codex', true)]);
      }
      const [claude, codex] = await Promise.all([hasKey('claude'), hasKey('codex')]);
      const [acpAgents, acpPresets] = await Promise.all([acpViews(settings.get().acpAgents), acpViews(ACP_PRESETS)]);
      const modelCatalog = policyOn ? { claude: catalog('claude'), codex: catalog('codex') } : undefined;
      return { ...settings.get(), modelCatalog, modelCatalogErrors: { ...catalogErrors }, acpAgents, acpPresets, agentKeys: { claude, codex }, openAtLogin: demo !== null ? demoOpenAtLogin : app.getLoginItemSettings().openAtLogin };
    },
    // macOS keeps the login item itself; the rest goes to settings.json. The demo keeps it all in memory.
    setSettings: async (s) => {
      const patch = validate.settings(s, catalog, settings.get().modelPermissions);
      if (patch.agentKey) {
        const { provider, key } = patch.agentKey;
        if (demo !== null) demoKeys[provider] = key !== null;
        else if (key === null) await deleteAgentKey(provider);
        else await saveAgentKey(provider, key);
      }
      if (patch.openAtLogin !== undefined) {
        if (demo !== null) demoOpenAtLogin = patch.openAtLogin;
        else app.setLoginItemSettings({ openAtLogin: patch.openAtLogin });
      }
      await settings.update(patch);
      if (patch.acpAgents) invalidateAccounts();
      if (patch.agentConnection || patch.agentProfile !== undefined || patch.hiddenBackends || patch.agentKey) win?.webContents.send(CHANNELS.onSnapshot, snapshot());
      if (patch.animateDockIcon !== undefined) dockIcon?.setEnabled(patch.animateDockIcon);
    },
    chatFile: (id, item, file, action) => {
      const owner = win;
      if (demo !== null || !owner || owner.isDestroyed()) return { status: 'missing' };
      return chatFile({
        state: session => chats.state(session), artifacts: ARTIFACTS_ROOT, downloads: app.getPath('downloads'),
        choose: async defaultPath => {
          const result = await dialog.showSaveDialog(owner, { title: 'Save As', defaultPath, properties: ['createDirectory'] });
          return result.canceled ? null : result.filePath ?? null;
        },
        reveal: source => shell.showItemInFolder(source),
        open: source => shell.openPath(source),
      }, id, item, file, action);
    },
    // Finder selects the file; it is never opened. The demo has no real files to show.
    revealFile: (path) => { if (demo === null) shell.showItemInFolder(validate.filePath(path)); },
    gitStatus: projectGit.status,
    gitDiff: projectGit.diff,
    gitAction: projectGit.act,
    projectRunOutput: (root, visible) => {
      if (typeof root !== 'string' || typeof visible !== 'boolean') throw new Error('Invalid output subscription.');
      runsOnBoard.output(root, visible);
    },
    projectRunWatch: (root, on) => {
      if (typeof root !== 'string' || typeof on !== 'boolean') throw new Error('Invalid project subscription.');
      return runsOnBoard.watch(root, on);
    },
    projectRunAction: (root, op) => {
      if (demo || typeof root !== 'string') throw new Error('Use Run on the installed project board.');
      return runsOnBoard.action(root, op);
    },
    projectRunPreview: (instance, root, value) => {
      if (typeof root !== 'string' || typeof instance !== 'string' || !win || !value || typeof value !== 'object' || !('kind' in value)) throw new Error('Invalid Run preview.');
      let view = runPreviews.get(instance);
      if (value.kind === 'clear') { runPreviews.delete(instance); return view?.clear(); }
      const result = runsOnBoard.result(root, instance);
      if (!result.url) throw new Error('Waiting for a preview address.');
      if (!view) { view = createPreview(win, instance); runPreviews.set(instance, view); }
      if (value.kind === 'open') return view.navigate(result.url, { typed: result.target.type === 'url' });
      if (value.kind === 'reload') return view.reload();
      if (value.kind === 'visible' && 'visible' in value && typeof value.visible === 'boolean') return view.visible(value.visible);
      throw new Error('Invalid Run preview action.');
    },
    listMindBoards: (root) => boards.list(root as string),
    readMindBoard: (root, id) => boards.read(root as string, id as string),
    updateMindBoard: (root, patch) => boards.update(root as string, patch as import('../shared/mindBoards.ts').MindPatch),
    removeMindBoard: (root, id) => boards.remove(root as string, id as string),
    pickMindBoardMedia: (root, id, at) => boards.pick(root as string, id as string, placement(at)),
    undoMindBoard: (root, id) => boards.undo(root as string, id as string, 'owner'),
    setMindBoardTile: (root, id, tile) => boards.setTile(root as string, id as string, tile),
    mindBoardComments: (root, id) => boards.comments(root as string, id as string),
    commentMindBoard: (root, id, patch) => boards.comment(root as string, id as string, patch, 'owner'),
    importMindBoardMedia: (root, id, files, at) => boards.importMedia(root as string, id as string, files as import('../shared/mindBoards.ts').IncomingMedia[], placement(at)),
    listFiles: (root, dir) => projectFiles.list(root, dir),
    previewFile: (root, file) => projectFiles.preview(root, file),
    // Board images: dropped or pasted bytes, or a dropped web address fetched once (boardImages.ts).
    importBoardImage: (value) => {
      if (boardImages === null) throw new Error('Agent canvas is still starting');
      const v = value as { kind?: unknown; name?: unknown; data?: unknown; url?: unknown } | null;
      if (v?.kind === 'bytes') return boardImages.importBytes(v.name, v.data);
      if (v?.kind === 'url') return boardImages.importUrl(v.url);
      throw new TypeError('an image import is bytes or a web address');
    },
    boardChatImage: (id) => {
      if (boardImages === null) throw new Error('Agent canvas is still starting');
      return boardImages.chatImage(id);
    },
    // Notes' pictures: dropped, pasted or picked bytes, one as a chat takes it, and the
    // clipboard's image for the board menu (noteImages.ts).
    importNoteImage: async (name, data) => {
      if (noteImages === null) throw new Error('Agent canvas is still starting');
      if (name && typeof name === 'object' && 'url' in name) {
        const image = await fetchDroppedImage(name.url, (url, init) => net.fetch(url, init));
        return noteImages.importBytes(image.name, image.bytes);
      }
      return noteImages.importBytes(name, data);
    },
    noteChatImage: (noteId, imageId) => {
      if (noteImages === null) throw new Error('Agent canvas is still starting');
      return noteImages.chatImage(noteId, imageId);
    },
    clipboardHasImage: async (...args) => {
      validate.noArgs(args);
      return (await clipboardImage().catch(() => null)) !== null;
    },
    importClipboardImage: async (...args) => {
      validate.noArgs(args);
      if (noteImages === null) throw new Error('Agent canvas is still starting');
      const img = await clipboardImage();
      if (img === null) return null;
      return noteImages.importBytes(`Pasted image.${img.type.split('/')[1]?.replace('jpeg', 'jpg').replace(/\+.*$/, '') ?? 'png'}`, new Uint8Array(await img.arrayBuffer()));
    },
    onWorkflows: () => workflowsMain?.state() ?? { runs: [] },
    workflows: (value) => {
      if (workflowsMain === null) throw new Error('Agent canvas is still starting');
      return workflowsMain.handle(value);
    },
    knowledge: (value) => {
      if (knowledge === null) throw new Error('Agent canvas is still starting');
      return knowledge.handle(value);
    },
    usage: (period) => {
      if (usage === null) throw new Error('Agent canvas is still starting');
      return usage.summary(validate.usagePeriod(period));
    },
    // The card id only: the pid comes from the last poll and the app from a fresh `ps`. The demo
    // runs no real session, so it never opens an app.
    showHost: (...args) => showHost(args, {
      pidOf: (cardId) => running?.hostPid?.(cardId) ?? null,
      processes: processTable,
      open: async (bundle) => {
        const failed = await shell.openPath(bundle);
        if (failed !== '') throw new Error(failed);
      },
    }),
  };
  schedules = wireSchedules({
    store: scheduleStore!, runs: store, snapshot: () => source.snapshot(), onCards: cb => source.onChange(cb),
    orchestrator: cwd => sessions.project(cwd)?.id ?? null, projects: () => Object.keys(sessions.projectChats()),
    agentProvider: () => providerOf(settings.get().agentConnection),
    publishProcessReport: () => reports!.publish(),
    startAgent: text => handlers.startAgent(text, []) as Promise<string>,
    startWorkflow: async ({ cwd, workflow, task, by }) => {
      if (!workflowsMain) throw new Error('Workflows are not available yet.');
      const run = await workflowsMain.service.start({ folder: cwd, workflow, task, by });
      return { runId: workflowsMain.runner.runs().find(r => r.id === run.id)!.steps[0]!.runId, name: run.name };
    },
    notify: (title, body) => {
      if (hidden || !Notification.isSupported()) return;
      const n = new Notification({ title, body });
      n.on('click', () => { reveal(win); win?.focus(); });
      n.show();
    },
    publish: s => { if (win !== null && !win.isDestroyed()) win.webContents.send(CHANNELS.onSchedules, s); },
    root: buildInfo?.root ?? null,
    releaseUnavailable: demo !== null ? 'The demo has no checkout to release.' : !buildInfo ? 'This copy was not built from a checkout.'
      : !app.isPackaged ? 'Only the installed app releases; this is a development build.' : null,
    env: () => childEnv(process.env, acpPath),
  });
  const requestsByMethod: InvokeHandlers = { ...handlers, ...schedules.handlers };
  canvasApi.schedules = schedules.clock;
  actions.schedules = schedules.clock;
  for (const method of Object.keys(requestsByMethod) as (keyof InvokeHandlers)[]) {
    const fn = requestsByMethod[method];
    ipcMain.handle(CHANNELS[method], (e, ...args: unknown[]) => {
      if (!trusted(e)) throw new Error('refused');
      return fn(...args);
    });
  }
  ipcMain.on(CHANNELS.closeChat, (e, id: unknown) => {
    if (!trusted(e)) return;
    try {
      chats.close(validate.sessionId(id));
    } catch { /* not a chat id */ }
  });
  return chats;
}

function accountsChanged(notice?: import('../shared/account.ts').AccountNotice): void {
  if (win !== null && !win.isDestroyed()) win.webContents.send(CHANNELS.onAccountsChanged, notice);
}

/** The owner's communication rules in force now (Settings → Agents), read by each engine whenever
    it starts or resumes a session, so an edit reaches the next one. */
const communicationRules = (): string | null => activeRules(settingsFile?.get().communicationRules);

/** What Settings shows of ACP agents: each one's program on this Mac, or null (not installed). */
async function acpViews<T extends AcpAgentConfig>(agents: readonly T[]): Promise<(T & AcpAgentView)[]> {
  return Promise.all(agents.map(async (a) => ({ ...a, path: await findProgram(a.command, acpPath), install: ACP_PRESETS.find((p) => p.command === a.command)?.install ?? null })));
}

/** The engine for the ACP agents in Settings (shared/acp.ts, docs/acp.md). Its sessions are
    cards from its own records; a change there rebuilds the views. */
async function createAcpEngine(env: Record<string, string>, recordsFile: string | null, resolveCodexPath?: () => Promise<string | null>, resolveClaude?: ResolveClaude): Promise<AcpEngine> {
  const engine = new AcpEngine({
    agents: () => settingsFile?.get().acpAgents ?? [],
    rules: communicationRules,
    resolve: (a) => findProgram(a.command, env.PATH ?? acpPath),
    env,
    claude: resolveClaude && {
      resolve: resolveClaude,
      read: async env => {
        const reader = new ClaudeEngine({ claudeHome: env.CLAUDE_CONFIG_DIR ?? dataPaths().claudeHome, env, resolveClaude });
        try { return await reader.options(undefined, true); }
        finally { await reader.stop(); }
      },
    },
    codex: resolveCodexPath && {
      resolve: resolveCodexPath,
      read: async (codexPath, env) => {
        const reader = new CodexEngine({ codexPath, env });
        try { return await reader.options(); }
        finally { await reader.stop(); }
      },
    },
    records: await AcpRecords.load(recordsFile),
    onChange: () => running?.engineChanged?.(),
    onTaskUpdate: (id, u, state, interrupted) => taskChanged(acpCardId(id), u, state, interrupted),
    safetyOf: id => savedSafety(acpCardId(id)),
    sessionTools,
    projectFor: id => projectFor(id),
    projectTools: project => canvasToolsStdio(project.tools, canvasApi),
    keepImages: (images) => attachmentStore.keepImages(images),
    // Per-turn tokens, when the agent reports them, go into Settings' usage analytics.
    onTurnUsage: (u) => {
      if (!(usage instanceof UsageStore)) return;
      usage.record({
        provider: 'acp', session: acpCardId(u.sessionId), cwd: u.cwd, model: u.model, turn: u.turn, at: u.at, long: false,
        input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, cacheWrite1h: 0, calls: 1,
      });
    },
  });
  await engine.refreshSavedModels();
  return engine;
}

/** Demo turns (AGENT_CANVAS_DEMO_TURNS): the card follows its scripted turn. One that took
    screenshots takes them for real, of this window (the full canvas and the strip at its top), so
    the card has files to show "To look at" with. */
function demoTurn(id: string, phase: DemoTurnPhase, answer?: string, shots?: boolean): void {
  if (!shots || !win) { running?.turn?.(id, phase, answer); return; }
  const shooting = win;
  void (async () => {
    const dir = path.join('/tmp', 'agent-canvas-demo-look', id);
    await fs.mkdir(dir, { recursive: true });
    const full = await shooting.webContents.capturePage();
    const { width } = full.getSize();
    const strip = await shooting.webContents.capturePage({ x: 0, y: 0, width: Math.round(width), height: 150 });
    const look: LookItem[] = [];
    for (const [name, image] of [['canvas-screenshot.png', full], ['strip-screenshot.png', strip]] as const) {
      const file = path.join(dir, name);
      await fs.writeFile(file, image.toPNG());
      look.push({ kind: 'image', path: file });
    }
    running?.turn?.(id, phase, answer, look);
  })().catch(() => running?.turn?.(id, phase, answer));
}

/** Demo mode drives no real Claude or Codex: scripted engines stand in. */
async function createEngines(claudeHome: string, lookup: Promise<ShellFacts>): Promise<Engines> {
  if (demo !== null) {
    const previewUrl = demoPreviewUrl();
    // The demo's ACP agents are real (e2e runs a stub): they keep no records past the run.
    const acp = await createAcpEngine(childEnv(process.env), null);
    return {
      acp,
      claude: demoEngine('claude', { onTaskUpdate: taskChanged, safetyOf: id => savedSafety(id), previewUrl, runTool: demoAgentTool, onAgentTurn: (id, turning) => running?.agentTurn?.(id, turning), onTurn: demoTurns ? demoTurn : undefined }),
      codex: demoEngine('codex', { onTaskUpdate: codexTask, safetyOf: id => savedSafety(CODEX_PREFIX + id), previewUrl, runTool: demoAgentTool, onAgentTurn: (id, turning) => running?.agentTurn?.(CODEX_PREFIX + id, turning), onTurn: demoTurns ? demoTurn : undefined }),
    };
  }
  const facts = await lookup;
  const resolveCodexPath = () => findCodex({ loginShell: async () => facts.codex, exists: existsSync });
  // Children get the login shell's PATH (a Dock launch has launchd's), asked once with codex.
  // Sessions started here learn where to save evidence (AGENTS.md "Artifacts").
  const env: Record<string, string> = { ...childEnv(process.env, facts.path), ...(process.env.CODEX_HOME && { CODEX_HOME: dataPaths().codexHome }), AGENT_CANVAS_ARTIFACTS: ARTIFACTS_ROOT };
  acpPath = env.PATH ?? acpPath;
  const resolveClaude = claudeResolver(env);
  const acp = await createAcpEngine(env, path.join(dataPaths().dataHome, 'acp-sessions.json'), resolveCodexPath, resolveClaude);
  return {
    acp,
    // Whether another program has a session open is the store's call, as of its last poll.
    // A rate limit event from either provider: an open profile page reads the accounts again.
    claude: new ClaudeEngine({
      keepImages: images => attachmentStore.keepImages(images),
      onTaskUpdate: taskChanged,
      claudeHome, env, resolveClaude, elsewhere: (id) => running?.owner(id) === 'elsewhere', onAccountChanged: () => accountsChanged('claude'),
      safetyOf: id => savedSafety(id), agentFolder: cwd => isAgentDirectory(agentCwd, cwd),
      workingElsewhere: (id) => {
        const s = running?.source.snapshot();
        return busyElsewhere(s ? cardOf(s, id) : undefined);
      },
      // A session in the agent's folder is the canvas agent: it gets the canvas tools and its own
      // system prompt.
      projectFor: id => projectFor(id),
      agentKey: { cwd: agentDirectory(agentCwd, 'claude-api'), read: () => readAgentKey('claude') },
      extras: agentExtras({ cwd: agentCwd, api: canvasApi, voiceGate: (tool, args) => voice.voiceGate(tool, args), toolRan: (name, args, r) => agui.hub.toolRan(name, args, !r.isError, r.text) }),
      sessionTools,
      rules: communicationRules,
    }),
    codex: new CodexEngine({
      turnLedger: new CodexTurnLedger(path.join(dataPaths().dataHome, 'codex-turns.sqlite')),
      onTaskUpdate: codexTask,
      agent: { projectFor: id => projectFor(CODEX_PREFIX + id), cwd: agentDirectory(agentCwd, 'codex-api'), loginCwd: agentDirectory(agentCwd, 'codex-login'), api: canvasApi, auth: keyLookup('codex') },
      codexPath: installedCodexPaths(facts.codex)[0] ?? null, resolveCodexPath, env,
      onAccountChanged: () => { accountsChanged('codex'); void running?.refreshCodexLimit?.(); },
      elsewhere: (id) => running?.owner(CODEX_PREFIX + id) === 'elsewhere',
      safetyOf: id => savedSafety(CODEX_PREFIX + id),
      sessionTools,
      rules: communicationRules,
    }),
  };
}

async function start(): Promise<void> {
  const { dataHome, claudeHome, codexHome } = dataPaths();
  // Board images live beside the layout; the demo keeps its copies in its throwaway profile, and
  // reads the files it shows by path from AGENT_CANVAS_DEMO_FILES, as its explorer does.
  const demoFiles = demo !== null ? process.env.AGENT_CANVAS_DEMO_FILES : undefined;
  const onDisk = (file: string): string => {
    if (!demoFiles || running === null) return file;
    const root = canvasRoots(running.source.snapshot()).find((r) => file.startsWith(`${r}/`));
    return root === undefined ? file : path.join(demoFiles, file.slice(root.length));
  };
  boardImages = createBoardImages({
    onDisk,
    dir: path.join(demo !== null ? app.getPath('userData') : dataHome, 'board-images'),
    items: () => running?.source.snapshot().layout.items ?? [],
    fetch: (url, init) => net.fetch(url, init),
    fetchFile: (url, init) => net.fetch(url, init),
    image: {
      encode: (file, max, format, onlyIfLarger) => {
        const img = nativeImage.createFromPath(file);
        if (img.isEmpty()) return null;
        const { width, height } = img.getSize();
        if (onlyIfLarger && Math.max(width, height) <= max) return null;
        const sized = Math.max(width, height) <= max ? img : img.resize(width >= height ? { width: max, quality: 'good' } : { height: max, quality: 'good' });
        return format === 'png' ? sized.toPNG() : sized.toJPEG(85);
      },
    },
  });
  // Notes' pictures live beside them, in a folder of their own (the board images' sweep keeps
  // only what board items name); the demo keeps them in its throwaway profile too.
  noteImages = createNoteImages({
    dir: path.join(demo !== null ? app.getPath('userData') : dataHome, 'note-images'),
    notes: () => running?.source.snapshot().layout.notes ?? [],
    fetchFile: (url, init) => net.fetch(url, init),
    image: {
      encode: (file, max, format, onlyIfLarger) => {
        const img = nativeImage.createFromPath(file);
        if (img.isEmpty()) return null;
        const { width, height } = img.getSize();
        if (onlyIfLarger && Math.max(width, height) <= max) return null;
        const sized = Math.max(width, height) <= max ? img : img.resize(width >= height ? { width: max, quality: 'good' } : { height: max, quality: 'good' });
        return format === 'png' ? sized.toPNG() : sized.toJPEG(85);
      },
    },
  });
  const all = await createEngines(claudeHome, shellLookup);
  engines = all;
  // Demo mode reads and writes nothing.
  const sessions = await SessionsFile.load(demo !== null ? null : path.join(dataHome, 'sessions.json'));
  // A card stays in the project it was started in, wherever its shell has stepped since.
  const folderHints = () => ({ startedIn: (id: string) => sessions.startedIn(id), projects: Object.keys(sessions.projectChats()) });
  running = await createSource(demo !== null ? { demo, acp: all.acp } : { demo: null, claudeHome, codexHome, dataHome, engines: all, appPid: process.pid, agentCwd, folderHints });
  const { source } = running;
  const settings = await SettingsFile.load(demo !== null ? null : path.join(dataHome, 'settings.json'));
  settingsFile = settings;
  if (demo !== null) usage = { summary: async (period) => demoUsageSummary(period, Date.now(), agentCwd) };
  else {
    const store = new UsageStore({
      dir: path.join(dataHome, 'usage'), claudeHome, codexHome, agentCwd,
      // The orchestrators on record, by card id (the store remembers ones later replaced).
      roles: () => Object.fromEntries(sessions.conversations().map(role => [role.id, { folder: role.folder, connection: role.connection }])),
      log: (msg) => { process.stderr.write(`agent-canvas: ${msg}\n`); },
    });
    usage = store;
    // The first read backfills history from the transcripts; later ones read only what is new.
    setTimeout(() => { void store.scan(); }, 15_000).unref();
  }

  protocol.handle(SCHEME, serveApp);
  if (DEV_URL !== null) {
    const csp = devCsp(PAGE_ORIGIN);
    session.defaultSession.webRequest.onHeadersReceived({ urls: [`${PAGE_ORIGIN}/*`] }, (details, cb) => {
      cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
    });
  }
  // The canvas needs no camera, notifications or the like; only "Copy resume command" asks for
  // anything, and a voice call the microphone (audio alone, for the app's own page).
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    if (permission === 'media') {
      const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      return cb(types.length > 0 && types.every((t) => t === 'audio') && isAppUrl(wc.getURL()));
    }
    cb(permission === 'clipboard-sanitized-write');
  });

  const store = await RunStore.load(demo === null ? path.join(dataHome, 'runs.json') : null);
  plans = await PlanStore.load(demo === null ? path.join(dataHome, 'plans.json') : null);
  // Demo mode keeps its open threads in memory, seeded with two of its own.
  threads = await ThreadStore.load(demo === null ? path.join(dataHome, 'openThreads.json') : null, demo === null ? [] : demoThreads(Date.now()));
  const chatNotes = await ChatNotes.load(demo === null ? path.join(dataHome, 'chatNotes.json') : null);
  knowledge = createKnowledgeMain({
    demo: demo !== null, dataDir: path.join(demo !== null ? app.getPath('userData') : dataHome, 'knowledge'), window: () => win,
    folders: () => [...Object.keys(sessions.projectChats()), ...source.snapshot().layout.zones.flatMap(z => (z.kind === 'folder' && z.path ? [z.path] : []))],
  });
  canvasApi.knowledge = knowledge.hook;
  // An old cancellation must never stop the owner's next turn.
  const stopAttempt = (id: string, attempt: string) => chats.withChat(id, async state => {
    if (!activeWorkflowAttempt(chats.state(id) ?? state, attempt)) return;
    const { engine, engineId } = chats.route(id);
    await engine.interrupt(engineId);
  });
  workflowsMain = await createWorkflowsMain({
    demo: demo !== null, dataDir: path.join(demo !== null ? app.getPath('userData') : dataHome, 'workflows'),
    runsFile: demo === null ? path.join(dataHome, 'workflow-runs.json') : null,
    queue: store, views: () => scheduler?.views() ?? [], sessions: () => source.snapshot().sessions,
    agent: () => source.snapshot().agent ?? null,
    // Stop run stops a step's turn as the owner's Stop button does.
    stopTurn: stopAttempt,
    knowledge: () => knowledge?.hook,
    folders: () => [...Object.keys(sessions.projectChats()), ...source.snapshot().layout.zones.flatMap(z => (z.kind === 'folder' && z.path ? [z.path] : []))],
    publish: s => { if (win !== null && !win.isDestroyed()) win.webContents.send(CHANNELS.onWorkflows, s); },
  });
  canvasApi.workflows = workflowsMain.service;
  scheduleStore = await ScheduleStore.load(demo === null ? path.join(dataHome, 'schedules.json') : null);
  reports = await ProcessReports.open(demo === null ? path.join(dataHome, 'process-reports.json') : null, {
    layout: () => source.snapshot().layout,
    apply: op => source.applyLayout(op),
    usage: () => usage!.summary('30d'),
    accounts: () => gatherAccounts(all),
    outcome: key => results?.outcome(key),
    worker: key => results?.worker(key),
  });
  canvasApi.publishProcessReport = () => reports!.publish();
  const checks = await OwnerChecks.load(demo === null ? path.join(dataHome, 'plan-checks.json') : null);
  const chats = registerIpc(source, all, sessions, settings, store, chatNotes, checks);
  operations = await OperationActivity.open(demo === null ? path.join(dataHome, 'operations.json') : null, queueSnapshotPush);
  results = await WorkerResults.open(demo === null ? path.join(dataHome, 'worker-results.json') : null, {
    artifactDir: id => artifacts.store.dirOf(id),
    changed: () => { queueSnapshotPush(); scheduler?.poke(); },
    read: (id, keys) => chats.withChat(id, async state => {
      const { engine, engineId } = chats.route(id);
      // Only outstanding deliveries on recovery need history. Release all pages together.
      const missing = new Set(keys);
      for (let page = 0; ; page++) {
        for (const item of state.items) if (item.kind === 'user') missing.delete(submissionKey(item.text) ?? '');
        if (!missing.size || !state.hasOlder || page >= 4) break;
        const before = state.items.length;
        await engine.loadOlder(engineId);
        state = chats.state(id) ?? state;
        if (state.items.length <= before) break;
      }
      const view = cardOf(source.snapshot(), id);
      return { state, interrupted: !!(engine.interruptions?.has(engineId) || view?.need === 'interrupted'), stopped: view?.stopped,
        uncertain: demo === null && (!view || view.state === 'unknown') };
    }),
    post: async (origin, worker, key, outcome, excerpt) => {
      await relay?.workerResult(origin, key, outcome).catch(console.error);
      const warning = verificationNotice(plans?.get(origin), results?.assignments().find(a => (a.attemptId ?? a.id) === key), excerpt);
      const text = warning ?? `Worker result · ${outcome}${excerpt ? '\n' + excerpt : ''}`;
      const { note, saved } = chatNotes.add(origin, text, !warning && (outcome === 'finished' || outcome === 'stopped') ? 'info' : 'warn', { key, worker });
      await saved;
      chats.note(origin, note);
    },
  });
  await results.restoreDeclarations((origin, worker, key) => {
    const matches = chatNotes.of(origin).filter(n => n.worker === worker && n.id === 'worker-result-' + key);
    const prefix = 'Worker result · finished\n';
    const text = matches.length === 1 && matches[0]!.text;
    return text && text.startsWith(prefix) ? text.slice(prefix.length) : undefined;
  });
  const background = canvasApi.background!;
  const discovery = Promise.resolve(running.refresh?.()).catch(console.error);
  relay = background.relay = await ProjectRelay.open(demo === null ? path.join(dataHome, 'project-requests.json') : null, {
    store,
    ...relayDirectory(background, () => source.snapshot(), sessions),
    profiles: background.profiles, mainCanvas: background.mainCanvas,
    operation: id => {
      const op = operations?.request(id);
      return op && JSON.stringify([op.id, op.via]);
    },
    approve: (card, ask) => browserAsk(card, ask),
    working: (id, key) => !!results?.assignments().some(a => a.worker === id && a.working && (a.attemptId ?? a.id) === key),
    worker: key => results?.worker(key),
    outcome: key => results?.outcome(key),
    async post(origin, id, text, warn) {
      const { note, saved } = chatNotes.add(origin, text, warn ? 'warn' : 'info', { key: 'project-' + id });
      await saved;
      chats.note(origin, note);
    },
    stop: stopAttempt,
    discovered: () => discovery,
  });
  void discovery.then(() => results?.recover()).catch(console.error);
  if (demo === null) await reports.initializeRoutine(async () => {
    if (!scheduleStore!.all().some(s => s.routine === 'process-report')) schedules!.clock.setRoutine('process-report', true);
    await scheduleStore!.flush();
  });
  voice.register();
  agui.register();
  artifacts.attach(chats);
  artifacts.register();
  browser.register();
  design.register();
  // Test-only: the demo sessions named get the design boards' MCP server (e2e/design.spec.ts).
  if (demo !== null && process.env.AGENT_CANVAS_DEMO_DESIGN) {
    const ids = process.env.AGENT_CANVAS_DEMO_DESIGN.split(',').map(s => s.trim()).filter(Boolean);
    const known = readSnapshot?.().sessions ?? [];
    await design.offerDemo(ids.flatMap(id => { const s = known.find(k => k.id === id); return s?.cwd ? [{ id, cwd: s.cwd }] : []; }), path.join(app.getPath('userData'), 'design-mcp.json'));
  }
  // Test-only: the demo sessions named get the browser tools' MCP server (e2e/browser.spec.ts).
  if (demo !== null && process.env.AGENT_CANVAS_DEMO_BROWSER) {
    await browser.offerDemo(process.env.AGENT_CANVAS_DEMO_BROWSER.split(',').map(s => s.trim()).filter(Boolean), path.join(app.getPath('userData'), 'browser-mcp.json'));
  }
  protocol.handle('canvas-media', request => new URL(request.url).host === 'artifact'
    ? artifacts.serve(request)
    : new URL(request.url).host === 'mind-board' && mindBoards !== null ? mindBoards.serve(request)
    : new URL(request.url).host === 'board' && boardImages !== null
    ? boardImages.serve(request)
    : new URL(request.url).host === 'note' && noteImages !== null
    ? noteImages.serve(request)
    : serveChatMedia(request, id => chats.state(id), (url, init) => net.fetch(url, init),
      id => source.snapshot().sessions.find(s => s.id === id)?.look?.flatMap(l => (l.path ? [l.path] : [])) ?? []));
  const push = () => {
    const s = readSnapshot!();
    const waiting = waitingCount(s);
    app.dock?.setBadge(waiting > 0 ? String(waiting) : '');
    dockIcon?.setTone(dockTone(s));
    win?.webContents.send(CHANNELS.onSnapshot, s);
  };
  scheduler?.onChange(push);
  scheduler?.onChange(() => workflowsMain?.runner.poke());
  threads.onChange(push);
  plans.onChange(push);
  source.onChange(() => {
    // The directory identifies reopened agent chats. Only keep startup ids while an
    // engine still owns them (including turns running after their panel closed).
    if (agentIds.size) {
      const claude = all.claude.owned();
      const codex = all.codex.owned();
      for (const id of agentIds) {
        if (!(id.startsWith(CODEX_PREFIX) ? codex.has(id.slice(CODEX_PREFIX.length)) : claude.has(id))) agentIds.delete(id);
      }
    }
    scheduler?.poke();
    workflowsMain?.runner.poke();
    push();
  });
  // An image the board shows by path is drawn again when its file changes, and as missing while it is gone.
  const boardFiles = watchBoardFiles({
    items: () => source.snapshot().layout.items ?? [],
    edit: (id, patch) => source.applyLayout({ type: 'editItem', id, patch }),
    watch: (file, onChange) => watchFile(onDisk(file), { interval: 1500, persistent: false }, (cur) => onChange(cur.mtimeMs)),
    unwatch: (file) => unwatchFile(onDisk(file)),
    stat: async (file) => (fileExists(onDisk(file)) ? (await fs.stat(onDisk(file))).mtimeMs : null),
  });
  source.onChange(() => boardFiles.sync());
  boardFiles.sync();
  // A usage limit that cut sessions off has reset: one notification (a click opens the canvas),
  // and with "Continue cut-off sessions automatically" a queued Continue each (limitResets.ts).
  const limitResets = new LimitResets({
    superseded: (id, at) => !!store.takeoverFor(id, at),
    // Settings → Routines' "Resume cut-off chats" continues them too, and records each reset.
    choice: () => schedules?.clock.limitChoice(settings.get().limitReset ?? 'ask') ?? settings.get().limitReset ?? 'ask',
    queue: (draft) => { const run = store.queue(draft); return schedules ? schedules.clock.limitQueued(run) : run; },
    notify: (count) => {
      if (hidden || !Notification.isSupported()) return;
      const n = new Notification(resetNotice(count));
      n.on('click', () => { reveal(win); win?.focus(); });
      n.show();
    },
  });
  source.onChange(() => { const s = source.snapshot(); limitResets.update(s.sessions, s.agent ?? null); });
  if (demo === null) void boardImages.sweep();
  if (demo === null) void noteImages.sweep();
  source.onChange(() => artifacts.sessionsChanged());
  scheduler?.onChange(() => artifacts.sessionsChanged());
  void artifacts.start();
  push();

  win = createWindow();
  if (!hidden) {
    const w = win;
    const icon = startDockIcon({ enabled: settings.get().animateDockIcon ?? true });
    dockIcon = icon;
    icon.setTone(dockTone(readSnapshot!()));
    // Hidden with ⌘H, or finishing work in the background after a quit: the planet holds still.
    const shown = () => icon.setHidden(w.isDestroyed() || !w.isVisible());
    w.on('show', shown);
    w.on('hide', shown);
    w.on('closed', () => icon.setHidden(true));
    app.on('will-quit', () => icon.dispose());
  }
  preview = createPreview(win);
  appUpdate.start();
  // A reloaded or crashed page has no chats open any more, and no pane for the preview to cover.
  win.webContents.on('did-navigate', () => { chats.closeAll(); preview?.show(null); browser.unwatchAll(); detachProjectRuns(); });
  win.webContents.on('render-process-gone', () => { chats.closeAll(); preview?.show(null); browser.unwatchAll(); detachProjectRuns(); });
  // Signed out on day one: after `claude` then /login in a terminal, the chats come back without
  // a restart. Demo engines are never signed out.
  if (demo === null) {
    const w = win;
    const signIn = new SignInWatch({
      engine: all.claude,
      visible: () => !w.isDestroyed() && w.isVisible() && !w.isMinimized(),
      onSignedIn: async () => {
        await running?.refresh?.();
        accountsChanged();
      },
    });
    w.on('focus', () => { void signIn.focus(); void running?.refreshCodexLimit?.(); });
    signIn.start();
  }
  if (demo === null && results) {
    const board = plans;
    const deliveries = results;
    const refresh = (changed?: ReadonlySet<string>) =>
      restoreDispatchLinks(board, deliveries.assignments(), codexHome, store.runs(), changed)
        .catch(error => console.warn('Plan dispatch history unavailable', error));
    // Let the provider finish indexing the final message. No history reads on
    // snapshot, polling or rendering, and no re-dispatch of the recorded work.
    const pending = new Set<string>();
    let timer: NodeJS.Timeout | undefined;
    refreshPlanLinks = id => {
      if (!id.startsWith('codex:')) return;
      pending.add(id);
      timer ??= setTimeout(() => {
        timer = undefined;
        void refresh(new Set(pending));
        pending.clear();
      }, 1500);
    };
    void refresh().then(() => restorePlanResults(board, deliveries, codexHome, id => artifacts.store.dirOf(id)))
      .then(async linked => {
        await chatNotes.restoreResults(linked, (id, note) => chats.note(id, note), owner => plans?.get(owner));
        await results?.restoreContinuations(linked, a => all.acp.previousContinuation(a.worker.slice(4), a.id, a.at));
      })
      .catch(error => console.warn('Legacy assignment details unavailable', error));
  }
  running.start();
  scheduler?.start();
  schedules?.start();
  // The open-threads scan reads the transcripts on disk now and then, and confirms each new
  // candidate with one small Haiku call through the app's own Claude sign-in. Nothing is sent
  // anywhere else; the demo reads nothing and calls no model.
  if (demo === null) {
    const facts = await shellLookup;
    threadScanner = new ThreadScanner({
      store: threads,
      claudeProjects: path.join(claudeHome, 'projects'),
      codexHome,
      agentCwd,
      judge: createJudge({ sdk: realSdk, cwd: dataHome, env: childEnv(process.env, facts.path) }),
      nameOf: (id) => source.snapshot().sessions.find((s) => s.id === id)?.name || undefined,
    });
    threadScanner.start();
  }
}

/** The sessions a quit would interrupt, by their card titles. */
function busySessions(): BusySession[] {
  if (engines === null) return [];
  const snapshot = running?.source.snapshot();
  const cards = snapshot?.sessions ?? [];
  return Object.values(engines).flatMap((engine) => engine.busy().map((b): BusySession => {
    const cardId = engine.provider === 'codex' ? CODEX_PREFIX + b.sessionId : engine.provider === 'acp' ? acpCardId(b.sessionId) : b.sessionId;
    // The agent is no card and has no name of its own.
    if (agentIds.has(cardId) || snapshot?.agent?.id === cardId || snapshot?.agentThreads?.some(t => t.id === cardId)) return { title: 'The canvas agent', reason: b.reason };
    const name = cards.find((c) => c.id === cardId)?.name;
    return { title: name || (engine.provider === 'codex' ? 'A Codex chat' : engine.provider === 'acp' ? 'An ACP agent chat' : 'A Claude session'), reason: b.reason };
  }));
}

/** A quit never cuts a session short: busy ones finish unseen, then the app exits (quit.ts). */
const quitFlow = new QuitFlow({
  busy: busySessions,
  hide: () => {
    if (win !== null && !win.isDestroyed()) win.hide();
    app.dock?.hide();
  },
  show: () => {
    if (!hidden) void app.dock?.show();
    reveal(win);
    win?.focus();
  },
  notify: (b) => {
    if (!Notification.isSupported()) return;
    const n = new Notification({
      title: b.reason === 'question' ? `${b.title} has a question` : `${b.title} needs your approval`,
      body: 'Agent canvas is finishing this session in the background. Open it to answer.',
    });
    n.on('click', () => quitFlow.reopened());
    n.show();
  },
  // Every engine stops (refusing new work) and the reader writes any save still waiting; one
  // failing does not cut the others short.
  stop: async () => {
    await scheduler?.stop();
    await workflowsMain?.stop();
    await schedules?.clock.stop();
    await operations?.flush();
    await results?.flush();
    await relay?.close();
    await reports?.stop();
    await Promise.allSettled([projectRuns?.close(), running?.stop(), threadScanner?.stop() ?? threads?.flush(), plans?.flush(), browser.stop(), ...Object.values(engines ?? {}).map((e) => e.stop())]);
  },
  // A second app.quit() never finishes when the quit began with a signal, so the exit is direct.
  exit: () => {
    quitting = true;
    exitApp(0);
  },
});

/** The login-shell lookup (its PATH and `codex`) starts at once, alongside Electron's own start-up. */
let shellLookup: Promise<ShellFacts> = Promise.resolve({ path: null, codex: null });

// One app writes the layout at a time; the demo writes nothing, so it may run beside the real one.
if (demo === null && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (demo === null) shellLookup = loginShellFacts().catch(() => ({ path: null, codex: null }));
  // Opening the app again (Launchpad, Spotlight, the Dock) while it finishes in the background
  // brings it back as it was.
  app.on('second-instance', () => {
    if (quitFlow.phase === 'finishing') quitFlow.reopened();
    else if (!hidden) { win?.show(); win?.focus(); }
  });
  app.on('web-contents-created', (_e, contents) => {
    restrictPreviewGuests(contents);
  });
  app.on('activate', () => {
    if (quitFlow.phase === 'finishing') quitFlow.reopened();
    else reveal(win);
  });
  app.on('window-all-closed', () => { /* stays in the Dock */ });
  // Cmd+Q, the menu's Quit and the Dock's Quit all land here.
  app.on('before-quit', (e) => {
    if (running === null) {
      quitting = true; // still starting: nothing to stop yet
      return;
    }
    e.preventDefault();
    void quitFlow.request();
  });
  // A signal (the terminal, npm run dev stopping) stops everything at once.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (running === null) exitApp(0);
      else void quitFlow.request({ force: true });
    });
  }
  app.whenReady().then(() => {
    // The Mac shutting down or restarting must not wait on a session: stop them now.
    powerMonitor.on('resume', () => accountsChanged('wake'));
    powerMonitor.on('shutdown', () => { if (running !== null) void quitFlow.request({ force: true }); });
    return start();
  }).catch((err: unknown) => {
    process.stderr.write(`agent-canvas: ${(err as Error).message}\n`);
    exitApp(1);
  });
}
