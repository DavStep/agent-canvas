// Exposes CanvasBridge to the page as `window.canvas`. Sandboxed preloads must be CommonJS and may
// load only `electron`, so build-electron bundles ipc.ts into this file.
import electron = require('electron');
import ipc = require('./ipc.ts');
import fileGesture = require('./chatFileGesture.ts');
import review = require('./planReviewGesture.ts');
import access = require('./accessGesture.ts');
import runGesture = require('./projectRunGesture.ts');
import voiceIpc = require('./voice/voiceIpc.ts');
import aguiChannels = require('../shared/agui/channels.ts');
import artifactsShared = require('../shared/artifacts.ts');
import browserShared = require('../shared/browser.ts');
import type { CanvasBridge, CanvasFiles, PreviewState, PreviewZoom } from '../shared/bridge.ts';
import type { ChatUpdate } from '../shared/chat.ts';
import type { GateRequest, HeardEvent, StageCommand, VoiceBridge } from '../shared/voice.ts';
import type { NeuralStatus } from '../shared/neuralVoices.ts';

const { contextBridge, ipcRenderer } = electron;
const { CHANNELS, chatChannel } = ipc;

ipcRenderer.on(ipc.WINDOW_FULLSCREEN_CHANGED, (_event, active: boolean) => {
  document.documentElement?.toggleAttribute('data-window-fullscreen', active);
});

// Native window controls keep their physical width when the renderer zooms.
if (process.platform === 'darwin') {
  let lastZoom = 0;
  const syncWindowChrome = () => {
    const zoom = electron.webFrame.getZoomFactor();
    if (zoom === lastZoom || !document.documentElement) return;
    lastZoom = zoom;
    document.documentElement.style.setProperty('--window-button-space', `${88 / zoom}px`);
    ipcRenderer.send(ipc.WINDOW_ZOOM_CHANGED);
  };
  window.addEventListener('DOMContentLoaded', syncWindowChrome, { once: true });
  window.addEventListener('resize', syncWindowChrome);
}

// Use the element's full currentSrc. Chromium can omit large pasted data URLs from
// its native context-menu event. Keep the menu gesture outside the page's public bridge.
function mediaMenu(event: MouseEvent | KeyboardEvent) {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const key = event instanceof KeyboardEvent;
  if (key && !(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return;
  const media = event.target.closest('[data-chat-media]') ?? event.target.closest('button')?.querySelector('[data-chat-media]');
  if (!(media instanceof HTMLImageElement || media instanceof HTMLVideoElement) || !media.currentSrc) return;
  event.preventDefault();
  event.stopPropagation();
  const rect = media.getBoundingClientRect();
  const zoom = electron.webFrame.getZoomFactor();
  const x = Math.round((key ? rect.left + rect.width / 2 : event.clientX) * zoom);
  const y = Math.round((key ? rect.top + rect.height / 2 : event.clientY) * zoom);
  const image = media instanceof HTMLImageElement;
  ipcRenderer.send(ipc.CHAT_MEDIA_MENU, { kind: image ? 'image' : 'video', src: media.currentSrc,
    name: media.dataset.chatMedia || '', x, y, canCopy: image ? media.naturalWidth > 0 : media.readyState >= 2 });
}
window.addEventListener('contextmenu', mediaMenu, true);
window.addEventListener('keydown', mediaMenu, true);

/** Listens to a pushed channel; the page gets the payload only, never the IPC event. */
function listen<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => { ipcRenderer.removeListener(channel, handler); };
}

function current<T>(channel: string, cb: (value: T) => void, read = (): Promise<T | null> => ipcRenderer.invoke(channel)) {
  return ipc.subscribeCurrent<T>(push => listen(channel, push), read, cb);
}

const clickedReview = review.planReviewGesture();
const clickedAccess = access.accessGesture();
const confirmedDefault = access.fullDefaultGesture();
const clickedFile = fileGesture.chatFileGesture();
const clickedRun = runGesture.projectRunGesture();

const bridge: CanvasBridge = {
  projectRunOutput: (root, visible) => ipcRenderer.invoke(CHANNELS.projectRunOutput, root, visible),
  projectRunWatch: (root, on) => ipcRenderer.invoke(CHANNELS.projectRunWatch, root, on),
  onProjectRun: (root, cb) => listen(CHANNELS.onProjectRun + ':' + root, cb),
  projectRunAction: (root, action) => {
    if (!clickedRun(root, action)) return Promise.reject(new Error('Choose this action on the project board.'));
    return ipcRenderer.invoke(CHANNELS.projectRunAction, root, action);
  },
  projectRunPreview: (instance, root, cmd) => ipcRenderer.invoke(CHANNELS.projectRunPreview, instance, root, cmd),
  onRunGuest: (instance, cb) => listen(CHANNELS.onRunGuest + ':' + instance, cb),
  onRunPreview: (instance, cb) => listen(CHANNELS.onRunPreview + ':' + instance, cb),
  onSnapshot: cb => current(CHANNELS.onSnapshot, cb),
  layoutOp: (op) => ipcRenderer.invoke(CHANNELS.layoutOp, op),
  reviewPlanStep: ({ owner, step, result, undo }) => {
    const request = { owner, step, result, undo };
    if (!clickedReview(request)) return Promise.reject(new Error('Use the review button on the plan step.'));
    return ipcRenderer.invoke(CHANNELS.reviewPlanStep, request);
  },
  markSeen: (ids) => ipcRenderer.invoke(CHANNELS.markSeen, ids),
  previewTakeover: (id, at) => ipcRenderer.invoke(CHANNELS.previewTakeover, id, at),
  confirmTakeover: (id, at, digest) => ipcRenderer.invoke(CHANNELS.confirmTakeover, id, at, digest),
  retryTakeover: (id, at) => ipcRenderer.invoke(CHANNELS.retryTakeover, id, at),
  dismissInterruption: (sessionId, undo) => ipcRenderer.invoke(CHANNELS.dismissInterruption, sessionId, undo === true),
  openChat: (sessionId) => ipcRenderer.invoke(CHANNELS.openChat, sessionId),
  // One chat's updates come on a channel of its own (see openChat for its current state).
  onChat: (sessionId, cb) => listen<ChatUpdate>(chatChannel(String(sessionId)), cb),
  closeChat: (sessionId) => { ipcRenderer.send(CHANNELS.closeChat, sessionId); },
  loadOlder: (sessionId) => ipcRenderer.invoke(CHANNELS.loadOlder, sessionId),
  messageAction: op => ipcRenderer.invoke(CHANNELS.messageAction, op),
  send: (...args) => ipcRenderer.invoke(CHANNELS.send, ...args),
  interrupt: (sessionId) => ipcRenderer.invoke(CHANNELS.interrupt, sessionId),
  answerApproval: (sessionId, approvalId, answer) => ipcRenderer.invoke(CHANNELS.answerApproval, sessionId, approvalId, answer),
  answerQuestion: (sessionId, questionId, answers) => ipcRenderer.invoke(CHANNELS.answerQuestion, sessionId, questionId, answers),
  setModel: (sessionId, model) => ipcRenderer.invoke(CHANNELS.setModel, sessionId, model),
  setMode: (sessionId, mode) => ipcRenderer.invoke(CHANNELS.setMode, sessionId, mode),
  onAccessRequest: (origin, cb) => current(CHANNELS.onAccessRequest + ':' + origin, cb,
    () => ipcRenderer.invoke(CHANNELS.onAccessRequest, origin)),
  decideAccess: (origin, request, decision) => {
    if (!clickedAccess(origin, request, decision)) return Promise.reject(new Error('Choose an action on the access review.'));
    return ipcRenderer.invoke(CHANNELS.decideAccess, origin, request, decision);
  },
  setSafety: (sessionId, level) => ipcRenderer.invoke(CHANNELS.setSafety, sessionId, level),
  moveHere: (sessionId) => ipcRenderer.invoke(CHANNELS.moveHere, sessionId),
  projectChoices: (...args) => ipcRenderer.invoke(CHANNELS.projectChoices, ...args),
  projectChat: cwd => ipcRenderer.invoke(CHANNELS.projectChat, cwd),
  existingFolders: paths => ipcRenderer.invoke(CHANNELS.existingFolders, paths),
  projectTask: (...args) => ipcRenderer.invoke(CHANNELS.projectTask, ...args),
  cancelStart: key => ipcRenderer.invoke(CHANNELS.cancelStart, key),
  newSession: (req, after, key) => ipcRenderer.invoke(CHANNELS.newSession, req, after, key),
  agentInfo: () => ipcRenderer.invoke(CHANNELS.agentInfo),
  orchestratorBackends: () => ipcRenderer.invoke(CHANNELS.orchestratorBackends),
  switchOrchestrator: (id, backend, resume) => ipcRenderer.invoke(CHANNELS.switchOrchestrator, id, backend, resume),
  startAgent: (...args) => ipcRenderer.invoke(CHANNELS.startAgent, ...args),
  onOpenSession: (cb) => listen<string>(CHANNELS.onOpenSession, (id) => { if (typeof id === 'string') cb(id); }),
  signOutClaude: (profile, identity) => ipcRenderer.invoke(CHANNELS.signOutClaude, profile, identity),
  signOutCodex: (profile, identity) => ipcRenderer.invoke(CHANNELS.signOutCodex, profile, identity),
  connectSubscription: (provider, name, existing) => ipcRenderer.invoke(CHANNELS.connectSubscription, provider, name, existing),
  nativeRuntimes: () => ipcRenderer.invoke(CHANNELS.nativeRuntimes),
  updateRuntime: (provider, scope, expectedPath, manager, target) => ipcRenderer.invoke(CHANNELS.updateRuntime, provider, scope, expectedPath, manager, target),
  accounts: (request) => ipcRenderer.invoke(CHANNELS.accounts, request),
  onAccountsChanged: (cb) => listen(CHANNELS.onAccountsChanged, cb),
  options: (provider, agent) => ipcRenderer.invoke(CHANNELS.options, provider, agent),
  pickFolder: () => ipcRenderer.invoke(CHANNELS.pickFolder),
  preview: (cmd) => ipcRenderer.invoke(CHANNELS.preview, cmd),
  onPreview: (cb) => listen<PreviewState>(CHANNELS.onPreview, cb),
  onPreviewZoom: (cb) => listen<PreviewZoom>(CHANNELS.onPreviewZoom, cb),
  openExternal: (url) => ipcRenderer.invoke(CHANNELS.openExternal, url),
  canOpenInEditor: () => ipcRenderer.invoke(CHANNELS.canOpenInEditor),
  getSettings: (refreshModels?: boolean) => ipcRenderer.invoke(CHANNELS.getSettings, refreshModels),
  setSettings: (s) => {
    if (s.newChatSafety === 'turbo' && !confirmedDefault()) return Promise.reject(new Error('Confirm Full access in Settings.'));
    return ipcRenderer.invoke(CHANNELS.setSettings, s);
  },
  showHost: (sessionId) => ipcRenderer.invoke(CHANNELS.showHost, sessionId),
  chatFile: (session, item, file, action) => {
    if (action !== 'info' && !clickedFile(session, item, file, action)) return Promise.reject(new Error('Choose the file in the reply.'));
    return ipcRenderer.invoke(CHANNELS.chatFile, session, item, file, action);
  },
  revealFile: (path) => ipcRenderer.invoke(CHANNELS.revealFile, path),
  gitStatus: root => ipcRenderer.invoke(CHANNELS.gitStatus, root),
  gitDiff: (root, file) => ipcRenderer.invoke(CHANNELS.gitDiff, root, file),
  gitAction: (root, action) => ipcRenderer.invoke(CHANNELS.gitAction, root, action),
  listFiles: (root, dir) => ipcRenderer.invoke(CHANNELS.listFiles, root, dir),
  previewFile: (root, file) => ipcRenderer.invoke(CHANNELS.previewFile, root, file),
  importBoardImage: (source) => ipcRenderer.invoke(CHANNELS.importBoardImage, source),
  boardChatImage: (itemId) => ipcRenderer.invoke(CHANNELS.boardChatImage, itemId),
  usage: (period) => ipcRenderer.invoke(CHANNELS.usage, period),
  runOp: (op) => ipcRenderer.invoke(CHANNELS.runOp, op),
  importNoteImage: (name, data) => ipcRenderer.invoke(CHANNELS.importNoteImage, name, data),
  noteChatImage: (noteId, imageId) => ipcRenderer.invoke(CHANNELS.noteChatImage, noteId, imageId),
  clipboardHasImage: () => ipcRenderer.invoke(CHANNELS.clipboardHasImage),
  importClipboardImage: () => ipcRenderer.invoke(CHANNELS.importClipboardImage),
  threadOp: (op) => ipcRenderer.invoke(CHANNELS.threadOp, op),
  permissions: () => ipcRenderer.invoke(CHANNELS.permissions),
  askPermission: (kind) => ipcRenderer.invoke(CHANNELS.askPermission, kind),
  onAppUpdate: cb => current(CHANNELS.onAppUpdate, cb),
  updateApp: (action?: string) => ipcRenderer.invoke(CHANNELS.updateApp, action),
  knowledge: (req) => ipcRenderer.invoke(CHANNELS.knowledge, req),
  onSchedules: cb => current(CHANNELS.onSchedules, cb),
  scheduleOp: (op) => ipcRenderer.invoke(CHANNELS.scheduleOp, op),
  scheduleTargets: () => ipcRenderer.invoke(CHANNELS.scheduleTargets),
  onWorkflows: cb => current(CHANNELS.onWorkflows, cb),
  listMindBoards: (...args) => ipcRenderer.invoke(CHANNELS.listMindBoards, ...args),
  readMindBoard: (...args) => ipcRenderer.invoke(CHANNELS.readMindBoard, ...args),
  updateMindBoard: (...args) => ipcRenderer.invoke(CHANNELS.updateMindBoard, ...args),
  removeMindBoard: (...args) => ipcRenderer.invoke(CHANNELS.removeMindBoard, ...args),
  pickMindBoardMedia: (...args) => ipcRenderer.invoke(CHANNELS.pickMindBoardMedia, ...args),
  undoMindBoard: (...args) => ipcRenderer.invoke(CHANNELS.undoMindBoard, ...args),
  setMindBoardTile: (...args) => ipcRenderer.invoke(CHANNELS.setMindBoardTile, ...args),
  importMindBoardMedia: (...args) => ipcRenderer.invoke(CHANNELS.importMindBoardMedia, ...args),
  onMindBoard: (cb) => listen(CHANNELS.onMindBoard, cb),
  mindBoardComments: (...args) => ipcRenderer.invoke(CHANNELS.mindBoardComments, ...args),
  commentMindBoard: (...args) => ipcRenderer.invoke(CHANNELS.commentMindBoard, ...args),
  selectMindBoard: (...args) => ipcRenderer.send(CHANNELS.selectMindBoard, ...args),
  workflows: (req) => ipcRenderer.invoke(CHANNELS.workflows, req),
};

contextBridge.exposeInMainWorld('canvas', bridge);

// A file's path lives only on this side of the bridge (webUtils); the page asks for it by File.
const files: CanvasFiles = {
  pathForFile: (file) => {
    try {
      return electron.webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
};
contextBridge.exposeInMainWorld('canvasFiles', files);

// Voice calls with the canvas agent (shared/voice.ts, electron/voice/voiceMain.ts).
const V = voiceIpc.VOICE_CHANNELS;
const voice: VoiceBridge = {
  status: () => ipcRenderer.invoke(V.status),
  setKey: (key) => ipcRenderer.invoke(V.setKey, key),
  askMic: () => ipcRenderer.invoke(V.askMic),
  tools: () => ipcRenderer.invoke(V.tools),
  instructions: () => ipcRenderer.invoke(V.instructions),
  prewarm: (options) => ipcRenderer.invoke(V.prewarm, options),
  connect: (offer, options) => ipcRenderer.invoke(V.connect, offer, options),
  runTool: (name, args, confirmed) => ipcRenderer.invoke(V.runTool, name, args, confirmed),
  setCallActive: (active) => { ipcRenderer.send(V.setCallActive, active); },
  onStage: (cb) => listen<StageCommand>(V.onStage, cb),
  answerStage: (id, text, isError) => { ipcRenderer.send(V.answerStage, id, text, isError); },
  onGate: (cb) => listen<GateRequest>(V.onGate, cb),
  answerGate: (id, answer) => { ipcRenderer.send(V.answerGate, id, answer); },
  direct: (req) => ipcRenderer.invoke(V.direct, req),
  listen: (cmd, lang) => ipcRenderer.invoke(V.listen, cmd, lang),
  onHeard: (cb) => listen<HeardEvent>(V.onHeard, cb),
  logStart: (meta) => ipcRenderer.invoke(V.logStart, meta),
  log: (events) => { ipcRenderer.send(V.log, events); },
  revealLogs: () => ipcRenderer.invoke(V.revealLogs),
  previewVoice: (voice, text) => ipcRenderer.invoke(V.previewVoice, voice, text),
  neuralStatus: () => ipcRenderer.invoke(V.neuralStatus),
  neuralDownload: () => ipcRenderer.invoke(V.neuralDownload),
  neuralRemove: () => ipcRenderer.invoke(V.neuralRemove),
  neuralWarm: (voice) => ipcRenderer.invoke(V.neuralWarm, voice),
  neuralSpeak: (req) => ipcRenderer.invoke(V.neuralSpeak, req),
  onNeural: (cb) => listen<NeuralStatus>(V.onNeural, cb),
};
contextBridge.exposeInMainWorld('canvasVoice', voice);

// The canvas agent's AG-UI stream (shared/agui, electron/agui.ts, docs/agui.md).
const A = aguiChannels.AGUI_CHANNELS;
const agui: import('../shared/agui/events.ts').AguiBridge = {
  onEvent(cb) {
    const off = listen<import('../shared/agui/events.ts').AguiEvent>(A.event, cb);
    ipcRenderer.invoke(A.snapshot).then(cb).catch(() => {});
    return off;
  },
  report: (patch) => { ipcRenderer.send(A.report, patch); },
  answer: (id, result) => { ipcRenderer.send(A.answer, id, result); },
};
contextBridge.exposeInMainWorld('canvasAgui', agui);

// A session's artifacts and the owner's comments on them (shared/artifacts.ts, electron/artifacts.ts).
const AR = artifactsShared.ARTIFACT_CHANNELS;
// Asked for before the page's own script runs, so cards draw with their strip the first time and
// do not grow a row a moment after they appear.
const firstCounts: Promise<Record<string, import('../shared/artifacts.ts').ArtifactCounts> | null> = ipcRenderer.invoke(AR.counts).catch(() => null);
const artifacts: import('../shared/artifacts.ts').ArtifactsBridge = {
  onCounts: cb => current(AR.counts, cb, () => firstCounts),
  get: (sessionId, includeFiles) => ipcRenderer.invoke(AR.get, sessionId, includeFiles),
  comment: (req) => ipcRenderer.invoke(AR.comment, req),
  editReviewDraft: (sessionId, thread, text) => ipcRenderer.invoke(AR.editReviewDraft, sessionId, thread, text),
  sendReview: (sessionId, selection) => ipcRenderer.invoke(AR.sendReview, sessionId, selection),
  resolve: (sessionId, thread, resolved) => ipcRenderer.invoke(AR.resolve, sessionId, thread, resolved),
  remove: (sessionId, thread) => ipcRenderer.invoke(AR.remove, sessionId, thread),
  reveal: (sessionId, media) => ipcRenderer.invoke(AR.reveal, sessionId, media),
  menu: (sessionId, media, point, frame) => ipcRenderer.invoke(AR.menu, sessionId, media, point, frame),
};
contextBridge.exposeInMainWorld('canvasArtifacts', artifacts);

// A session's browser while an agent drives it (shared/browser.ts, electron/browser.ts): its small
// view, frames for the one session watched, and the owner's Stop.
const BR = browserShared.BROWSER_CHANNELS;
const browser: import('../shared/browser.ts').BrowserBridge = {
  onViews: cb => current(BR.views, cb),
  watch(sessionId, cb) {
    const off = listen<import('../shared/browser.ts').BrowserFrame>(BR.frame, (f) => { if (f.sessionId === sessionId) cb(f); });
    ipcRenderer.send(BR.watch, sessionId);
    return () => { off(); ipcRenderer.send(BR.unwatch, sessionId); };
  },
  stop: (sessionId) => ipcRenderer.invoke(BR.stop, sessionId),
  allow: (sessionId) => ipcRenderer.invoke(BR.allow, sessionId),
};
contextBridge.exposeInMainWorld('canvasBrowser', browser);
