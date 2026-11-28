// The call: starts a line (the realtime voice, speech mode over the canvas agent's chat, or the
// scripted preview), runs every tool call, keeps the stage and the canvas in step with what is
// being said, holds writes until the owner says yes, and keeps a record of everything. It lives
// above the page's views, so a call survives the panel closing.
//
// Adapted from voicestage by snek-git, used with permission (web/js/call.js). See NOTICE.
import { callContext, END_CALL_TOOL, GREETING, isStageTool, WAIT_TOOL, SILENT_TOOLS, type CallLogEvent, type GateRequest, type StageCommand, type VoiceBridge, type VoiceMode, type VoiceTool } from '../../../shared/voice.ts';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import type { UsagePeriod, UsageSummary } from '../../../shared/usage.ts';
import { describeWrite, pendingGate, twoStepGate } from './consent.ts';
import { createDirector, targetKey, type Target } from './director.ts';
import type { LineHandlers, Phase, VoiceLine } from './line.ts';
import { startRealtime } from './realtime.ts';
import { realtimeVoiceOf, voiceSettings } from './settings.ts';
import { startSpeech, type AgentChat, type ListenWith } from './speech.ts';
import { clearStage, createStageStore, describeStage, lightUp, pinCard, showCard, type StageCard, type StageCardKind } from './stage.ts';
import { factsFor, factsText } from './stageFacts.ts';
import { resolveTarget } from './targets.ts';
import { callRecord, callTitle, createTranscript, type ToolLine } from './transcript.ts';

export type CallView = 'docked' | 'full';
export interface GateView { label: string; source: 'realtime' | 'agent' }

export interface CallState {
  on: boolean;
  mode: VoiceMode | 'preview' | null;
  phase: Phase;
  heard: string;
  heardDone: boolean;
  said: string;
  /** A problem mid-call, or why the call ended (then shown with Call again). */
  error: string | null;
  muted: boolean;
  /** Named after what the owner asked first. */
  title: string;
  step: string | null;
  /** A change waiting for the owner's yes. */
  gate: GateView | null;
  view: CallView;
  /** How the owner is heard in speech mode. */
  listenWith: ListenWith | null;
}

const IDLE: CallState = { on: false, mode: null, phase: 'connecting', heard: '', heardDone: false, said: '', error: null, muted: false, title: '', step: null, gate: null, view: 'docked', listenWith: null };

export interface CallDeps {
  bridge: VoiceBridge | null;
  snapshot(): Snapshot | null;
  layout(): Layout | null;
  /** What on the canvas can be pointed at (targets.ts). */
  targets(): Target[];
  /** Glide the canvas to it. */
  travel(t: Target): void;
  /** The canvas agent's chat: speech mode talks in it, and a realtime call leaves its record there. */
  agentChat: AgentChat;
  usage(period: UsagePeriod): Promise<UsageSummary>;
  now?: () => number;
  lang?: string;
  /** No sound: replies come out at speaking pace only (hidden test runs). */
  silent?: boolean;
}

/** Spoken shortcuts in speech mode, answered by the app at once instead of a turn of the agent. */
const BYE = /^(ok(ay)?[, ]+)?(bye|good ?bye|hang up|end (the )?call|that'?s all)\b/i;
const PIN = /^(please )?pin (that|it|this)( one| card)?[.!]?$/i;
const CLEAR = /^(please )?clear (the )?stage[.!]?$/i;

/** What a scripted preview line may use of the call. */
export interface CallHost {
  readonly state: CallState;
  runTool(name: string, args: Record<string, unknown>): Promise<string>;
  targets(): Target[];
}
export type PreviewScript = (h: LineHandlers, call: CallHost) => VoiceLine;

const FLUSH_MS = 800;
const LOG_KEEP = 400;

export function createCall(deps: CallDeps) {
  const now = deps.now ?? (() => Date.now());
  let state: CallState = IDLE;
  const listeners = new Set<() => void>();
  const stage = createStageStore();
  let line: VoiceLine | null = null;
  let director: ReturnType<typeof createDirector> | null = null;
  let transcript = createTranscript();
  let utterances: string[] = [];
  let toolLines: ToolLine[] = [];
  let startedAt = 0;
  let cancelled = false;
  const gate = twoStepGate();
  const usageCache = new Map<UsagePeriod, UsageSummary>();
  const usageListeners = new Set<() => void>();
  const pending = pendingGate((id, ok, reason) => {
    deps.bridge?.answerGate(id, ok ? { ok: true } : { ok: false, reason });
    emit('write_gate', { id, ok, reason, source: 'agent' });
    set({ gate: null });
  });

  // ---- the record ----
  const logRing: CallLogEvent[] = [];
  let logBuffer: CallLogEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const logListeners = new Set<() => void>();
  function emit(type: string, data: Record<string, unknown> = {}): void {
    const e: CallLogEvent = { at: now(), type, ...data };
    logRing.push(e);
    if (logRing.length > LOG_KEEP) logRing.splice(0, logRing.length - LOG_KEEP);
    logBuffer.push(e);
    logListeners.forEach((l) => l());
    if (flushTimer === undefined) flushTimer = setTimeout(flush, FLUSH_MS);
  }
  function flush(): void {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    if (logBuffer.length && deps.bridge) deps.bridge.log(logBuffer);
    logBuffer = [];
  }

  // ---- state ----
  function set(patch: Partial<CallState>): void {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  }

  // ---- pointing ----
  const stageTargets = (): Target[] => stage.get().cards.map((c) => ({ key: targetKey('card', c.id), kind: 'card' as const, id: c.id, name: titleOf(c) }));
  const allTargets = (): Target[] => [...stageTargets(), ...deps.targets()];

  function titleOf(c: StageCard): string {
    return factsFor(c, deps.snapshot(), deps.layout(), usageCache.get(c.period) ?? null, now())?.title ?? c.id;
  }

  /** Lights a target and glides the canvas to it; a card on the stage lights its card, and the
      session or zone it shows. */
  function focus(t: Target, source: string): void {
    const s = stage.get();
    if (s.lit?.key === t.key) return;
    let onCanvas: Target | null = t;
    if (t.kind === 'card') {
      const card = s.cards.find((c) => c.id === t.id);
      onCanvas = card?.ref ? deps.targets().find((x) => x.id === card.ref) ?? null : null;
      stage.set(lightUp(s, onCanvas ?? t, now()));
      if (card) stage.set({ ...stage.get(), current: card.id });
    } else stage.set(lightUp(s, t, now()));
    if (onCanvas && onCanvas.kind !== 'card') deps.travel(onCanvas);
    if (state.view === 'full') set({ view: 'docked' });
    emit('point', { key: t.key, name: t.name, source });
  }

  // ---- the stage's tools (the same for the realtime voice and the agent's MCP tools) ----
  async function loadUsage(period: UsagePeriod): Promise<UsageSummary | null> {
    try {
      const u = await deps.usage(period);
      usageCache.set(period, u);
      usageListeners.forEach((l) => l());
      return u;
    } catch {
      return null;
    }
  }

  async function runStage(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);
    const ok = (text: string) => ({ text, isError: false });
    const fail = (text: string) => ({ text, isError: true });
    switch (name) {
      case 'point_at': {
        const t = resolveTarget(allTargets(), str('kind'), str('id'), str('name'));
        if (!t) return fail(`Nothing on the canvas is called ${str('name') ?? str('id') ?? 'that'}. canvas_overview lists what is there.`);
        focus(t, 'tool');
        return ok(`Pointed at the ${t.kind === 'card' ? 'stage card' : t.kind} "${t.name}".`);
      }
      case 'show_card': {
        const kind = str('kind') as StageCardKind | undefined;
        if (kind !== 'session' && kind !== 'zone' && kind !== 'usage' && kind !== 'threads' && kind !== 'widget') return fail('show_card needs a kind: session, zone, usage or threads.');
        const period = (['today', '7d', '30d', 'all'] as const).find((p) => p === str('period')) ?? '7d';
        let ref: string | null = null;
        let t: Target | null = null;
        if (kind === 'widget') {
          // A generative widget (render_widget with place stage): main made it; its id is enough.
          ref = str('id') ?? null;
          if (!ref || !/^w-[a-z0-9-]+$/.test(ref)) return fail('A widget card needs the widget id from render_widget.');
        } else if (kind === 'session' || kind === 'zone') {
          t = resolveTarget(deps.targets(), kind, str('id'), str('name') ?? str('id'));
          if (!t) return fail(`There is no ${kind} ${str('id') ?? ''} on the canvas. canvas_overview lists them.`);
          ref = t.id;
        }
        const shown = showCard(stage.get(), kind, ref, period, now());
        stage.set(shown.state);
        if (t) focus(t, 'show_card');
        else if (state.view === 'full') set({ view: 'docked' });
        if (kind === 'usage') await loadUsage(period);
        const facts = factsFor(shown.card, deps.snapshot(), deps.layout(), usageCache.get(period) ?? null, now());
        emit('show_card', { id: shown.card.id, dropped: shown.dropped });
        return ok(`Showing ${shown.card.id}.${shown.dropped.length ? ` Took off ${shown.dropped.join(', ')}, the oldest.` : ''} It shows: ${facts ? factsText(facts) : 'nothing yet'}.`);
      }
      case 'pin_card': {
        const r = pinCard(stage.get(), str('id') ?? null, now());
        if (!r.card) return fail('There is no card on the stage to pin.');
        stage.set(r.state);
        emit('pin', { id: r.card.id });
        return ok(`Pinned ${r.card.id}: it stays until it is cleared.`);
      }
      case 'clear_stage': {
        const ids = Array.isArray(args.ids) ? args.ids.map(String) : null;
        const r = clearStage(stage.get(), ids && ids.length ? ids : null, args.all === true);
        stage.set(r.state);
        emit('clear', { removed: r.removed });
        return ok(r.removed.length ? `Cleared ${r.removed.join(', ')}. ${describeStage(stage.get(), titleOf)}` : `Nothing to clear. ${describeStage(stage.get(), titleOf)}`);
      }
      case 'read_stage':
        return ok(describeStage(stage.get(), titleOf));
      default:
        return fail(`Unknown stage tool ${name}.`);
    }
  }

  // ---- every tool of a realtime (or preview) call ----
  let voiceTools: VoiceTool[] = [];
  async function onTool(name: string, args: Record<string, unknown>): Promise<string> {
    const started = performance.now();
    emit('tool_call', { name, args });
    let result: { text: string; isError: boolean };
    try {
      if (name === WAIT_TOOL) result = { text: 'Listening.', isError: false };
      else if (name === END_CALL_TOOL) {
        line?.afterSpeech(() => hangUp(null));
        result = { text: 'Hanging up.', isError: false };
      } else if (isStageTool(name)) result = await runStage(name, args);
      else if (!deps.bridge) result = { text: 'The canvas tools are not available here.', isError: true };
      else {
        const write = voiceTools.find((t) => t.name === name)?.write ?? false;
        if (write) {
          const verdict = gate.check(name, args, args.confirmed === true, utterances);
          emit('write_gate', { name, confirmed: args.confirmed === true, verdict, source: 'realtime' });
          if (verdict === 'ask') {
            set({ gate: { label: describeWrite(name, args), source: 'realtime' } });
            result = { text: `${name} changes things. Say exactly what it will do (${describeWrite(name, args)}), ask the owner to confirm, and wait for their yes. Then call it again with confirmed true. It runs only after they have said yes.`, isError: true };
          } else {
            set({ gate: null });
            result = await deps.bridge.runTool(name, args, true);
          }
        } else result = await deps.bridge.runTool(name, args, false);
      }
    } catch (e) {
      result = { text: `That did not work: ${e instanceof Error ? e.message : String(e)}`, isError: true };
    }
    toolLines.push({ name, args, result: result.text, isError: result.isError });
    emit('tool_result', { name, ms: Math.round(performance.now() - started), isError: result.isError, result: result.text.slice(0, 2000) });
    return result.text;
  }

  // ---- the canvas agent's MCP stage tools and write gate, in speech mode ----
  const offStage = deps.bridge?.onStage((cmd: StageCommand) => {
    if (!state.on) { deps.bridge?.answerStage(cmd.id, 'No voice call is on.', true); return; }
    emit('tool_call', { name: cmd.tool, args: cmd.args, source: 'agent' });
    void runStage(cmd.tool, cmd.args).then((r) => {
      emit('tool_result', { name: cmd.tool, isError: r.isError, result: r.text, source: 'agent' });
      deps.bridge?.answerStage(cmd.id, r.text, r.isError);
    });
  });
  const offGate = deps.bridge?.onGate((req: GateRequest) => {
    if (!state.on) { deps.bridge?.answerGate(req.id, { ok: false, reason: 'No call is on.' }); return; }
    const label = describeWrite(req.tool, req.args);
    pending.open({ id: req.id, tool: req.tool, args: req.args, label });
    set({ gate: { label, source: 'agent' } });
    emit('write_gate', { id: req.id, name: req.tool, args: req.args, verdict: 'ask', source: 'agent' });
    void line?.announce?.(`${label}. Shall I go ahead? Say yes or no.`);
  });

  /** Speech mode hears every utterance first: the write gate's answer, and a few shortcuts. */
  function intercept(text: string): boolean {
    if (pending.pending) {
      if (pending.heard(text)) return true;
      void line?.announce?.('Say yes to go ahead, or no.');
      return true;
    }
    if (BYE.test(text.trim())) {
      // A goodbye cuts in: whatever was being read stops, and the call ends after one word.
      line?.stopSpeaking();
      void line?.announce?.('Bye.').then(() => hangUp(null));
      return true;
    }
    if (PIN.test(text.trim())) {
      void runStage('pin_card', {}).then((r) => line?.announce?.(r.isError ? 'There is nothing on the stage to pin.' : 'Pinned.'));
      return true;
    }
    if (CLEAR.test(text.trim())) {
      void runStage('clear_stage', {}).then(() => line?.announce?.('Cleared.'));
      return true;
    }
    return false;
  }

  function handlers(): LineHandlers {
    return {
      onPhase: (p) => set({ phase: p, ...(p === 'speaking' || p === 'acting' ? { error: null } : {}) }),
      onHeard: (text, done) => {
        transcript.heard(text);
        if (done && text.trim()) {
          utterances.push(text.trim());
          emit('heard', { text });
        }
        set({ heard: text, heardDone: done, title: state.title || (done ? callTitle(text) : '') });
      },
      onSaid: (text) => {
        transcript.said(text);
        set({ said: text });
        director?.onSaid(text);
      },
      onScript: (text, final) => director?.onScript(text, final),
      onTool,
      onError: (message) => { emit('error', { message }); set({ error: message }); },
      onDropped: (reason) => hangUp(reason),
      onStep: (step, ms) => { set({ step }); emit('connect_step', { step, ms }); },
      onConnected: (ms) => emit('connected', { ms }),
      onEvent: (direction, event) => {
        // Audio deltas and the like are noise in the record; what matters is kept.
        const type = String(event.type ?? '');
        if (/delta|audio_buffer\.append/.test(type)) return;
        emit(direction === 'in' ? 'server_event' : 'client_event', { event: type });
      },
    };
  }

  // ---- starting and ending ----

  async function start(opts: { mode?: VoiceMode; preview?: PreviewScript } = {}): Promise<void> {
    if (state.on) return;
    cancelled = false;
    const settings = voiceSettings();
    const status = deps.bridge ? await deps.bridge.status().catch(() => null) : null;
    const wantRealtime = (opts.mode ?? settings.mode) === 'realtime';
    const mode: CallState['mode'] = opts.preview ? 'preview' : wantRealtime && status?.hasKey ? 'realtime' : 'speech';
    const listenWith: ListenWith | null = mode !== 'speech' ? null
      : status?.listener ? 'listener'
      : typeof window !== 'undefined' && ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) && !status?.demo ? 'web' : 'none';
    transcript = createTranscript();
    utterances = [];
    toolLines = [];
    startedAt = now();
    gate.clear();
    stage.set({ ...stage.get(), cards: stage.get().cards.filter((c) => c.pinned), lit: null, current: null });
    set({ ...IDLE, on: true, mode, listenWith, view: state.view });
    deps.bridge?.setCallActive(true);
    void deps.bridge?.logStart({ mode, listenWith }).catch(() => {});
    emit('call_start', { mode, listenWith, realtimeWanted: wantRealtime, hasKey: status?.hasKey ?? false });
    director = createDirector({
      targets: allTargets,
      ask: settings.directorModel && deps.bridge && mode !== 'preview'
        ? (req) => deps.bridge!.direct(req).then((a) => { emit('director', { clauses: req.clauses, picks: a.picks, ms: a.ms }); return a.picks; })
        : undefined,
      focus: (t, source) => focus(t, source),
    });
    const h = handlers();
    try {
      if (mode === 'realtime' || mode === 'speech') {
        // The microphone first, in context: macOS asks the first time.
        const mic = status && status.mic !== 'granted' ? await deps.bridge!.askMic() : 'granted';
        if (mode === 'realtime' && mic !== 'granted') throw new Error('The microphone is off for Agent canvas. Turn it on in System Settings → Privacy & Security → Microphone, then call again.');
        if (mode === 'speech' && mic !== 'granted' && listenWith !== 'none') set({ error: 'The microphone is off for Agent canvas, so type your questions below. Turn it on in System Settings → Privacy & Security → Microphone.' });
      }
      let next: VoiceLine;
      if (opts.preview) next = opts.preview(h, { get state() { return state; }, runTool: onTool, targets: allTargets });
      else if (mode === 'realtime') {
        voiceTools = await deps.bridge!.tools();
        const overview = await deps.bridge!.runTool('canvas_overview', {}, false).catch(() => ({ text: '{}', isError: true }));
        // The on-device listener, when there is one, shows the owner's words while they speak.
        const lang = deps.lang ?? navigator.language ?? 'en-US';
        next = await startRealtime(deps.bridge!, h, callContext(overview.text, new Date()), GREETING, { voice: realtimeVoiceOf(settings), silentTools: SILENT_TOOLS },
          status?.listener ? (/^[A-Za-z_-]{2,16}$/.test(lang) ? lang : 'en-US') : null);
      } else {
        next = await startSpeech(deps.bridge, deps.agentChat, h, {
          listenWith: state.listenWith === 'none' || state.error ? 'none' : listenWith ?? 'none',
          voice: settings.speechVoice, lang: deps.lang ?? navigator.language ?? 'en-US', silent: deps.silent || status?.silent === true, intercept,
          greeting: listenWith === 'none' ? 'Hi. Type to me below.' : 'Hi, what can I do?',
          engine: settings.speechEngine, neuralVoice: settings.neuralVoice, speed: settings.speed, volume: settings.volume,
        });
      }
      if (cancelled) { next.stop(); return; }
      line = next;
      set({});
    } catch (e) {
      emit('start_failed', { error: e instanceof Error ? e.message : String(e) });
      hangUp(e instanceof Error && e.name === 'NotAllowedError' ? 'The microphone is not allowed for Agent canvas. Allow it in System Settings → Privacy & Security → Microphone.' : e instanceof Error ? e.message : String(e));
    }
  }

  function hangUp(reason: string | null): void {
    if (!state.on) return;
    emit('call_end', { reason: reason ?? 'hung_up', minutes: (now() - startedAt) / 60_000, stage: stage.get().cards.map((c) => c.id) });
    cancelled = true;
    const ended = line;
    line = null;
    ended?.stop();
    pending.cancelAll('The call ended before the owner said yes, so nothing was done.');
    gate.clear();
    deps.bridge?.setCallActive(false);
    director = null;
    // Pinned cards stay after the call; the rest, and the light, go.
    stage.set({ cards: stage.get().cards.filter((c) => c.pinned), lit: null, current: null });
    // A realtime call leaves its record in the canvas agent's chat, so it is a thread in its
    // history and the agent knows what was said and done. Speech mode talked there already.
    const turns = transcript.turns();
    if (state.mode === 'realtime' && turns.some((t) => t.speaker === 'owner')) {
      const record = callRecord(turns, toolLines, (now() - startedAt) / 60_000);
      const id = deps.agentChat.current();
      void (id ? deps.agentChat.send(id, record) : deps.agentChat.start(record)).catch(() => {});
    }
    flush();
    set({ on: false, error: reason, gate: null, muted: false, phase: 'connecting' });
  }

  const api = {
    get state(): CallState { return state; },
    stage,
    subscribe(l: () => void): () => void { listeners.add(l); return () => listeners.delete(l); },
    start,
    hangUp,
    /** A call with no line, for looking at the call view without a key or a microphone. */
    preview(script: PreviewScript): Promise<void> {
      if (state.on) hangUp(null);
      return start({ preview: script });
    },
    setMuted(muted: boolean): void {
      line?.setMuted(muted);
      set({ muted });
      emit(muted ? 'muted' : 'unmuted');
    },
    ask(text: string): void {
      const t = text.trim();
      if (!t) return;
      emit('typed', { text: t });
      line?.ask(t);
    },
    /** Confirm or Cancel pressed for the change waiting on the owner. */
    answerGate(ok: boolean): void {
      if (state.gate?.source === 'agent') pending.click(ok);
      else if (state.gate?.source === 'realtime') {
        if (ok && gate.click()) line?.note('The owner pressed Confirm for the change you asked about: call the same tool again now with confirmed true.');
        else { gate.clear(); line?.note('The owner pressed Cancel: do not make that change. Ask what they want instead.'); }
        set({ gate: null });
      }
    },
    stopSpeaking(): void { line?.stopSpeaking(); },
    dismiss(): void { set({ error: null }); },
    setView(view: CallView): void { set({ view }); },
    /** What has been said so far, turn by turn (the globe's words, the layer's captions). */
    turns: () => transcript.turns(),
    runTool: onTool,
    runStage,
    /** Card and pin buttons on the stage. */
    unpin(id: string): void { stage.set({ ...stage.get(), cards: stage.get().cards.map((c) => (c.id === id ? { ...c, pinned: false } : c)) }); },
    pin(id: string): void { stage.set(pinCard(stage.get(), id, now()).state); },
    remove(id: string): void { stage.set(clearStage(stage.get(), [id]).state); },
    /** The light goes out: after a few seconds, or when the owner clicks what it lights. */
    unlight(): void { if (stage.get().lit) stage.set({ ...stage.get(), lit: null }); },
    usageFor(period: UsagePeriod): UsageSummary | null {
      if (!usageCache.has(period)) void loadUsage(period);
      return usageCache.get(period) ?? null;
    },
    onUsage(l: () => void): () => void { usageListeners.add(l); return () => usageListeners.delete(l); },
    log: (): readonly CallLogEvent[] => logRing,
    onLog(l: () => void): () => void { logListeners.add(l); return () => logListeners.delete(l); },
    dispose(): void { hangUp(null); offStage?.(); offGate?.(); },
  };
  return api;
}

export type CallApi = ReturnType<typeof createCall>;
