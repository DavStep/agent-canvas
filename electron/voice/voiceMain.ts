// The main process's side of voice calls (shared/voice.ts VoiceBridge): the OpenAI key in the
// Keychain and the realtime key minted from it (realtime.ts), the realtime voice's canvas tools
// run on the canvas agent's own handlers, the stage and the write gate for the canvas agent's MCP
// tools while a call is on, the director's model, the on-device listener, and each call's record.
//
// Adapted from voicestage by snek-git, used with permission. See NOTICE.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ipcMain, shell, systemPreferences, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { CanvasApi, CanvasTool, ToolResult } from '../../server/agent/tools.ts';
import { VOICE_INSTRUCTIONS, VOICE_MANNER } from '../../server/voice/prompt.ts';
import { runVoiceTool, voiceTools } from '../../server/voice/voiceTools.ts';
import type { CallLogEvent, DirectorAnswer, DirectorRequest, GateAnswer, HeardEvent, MicState, RealtimeOptions, VoiceStatus } from '../../shared/voice.ts';
import { DEFAULT_REALTIME_VOICE } from '../../shared/voice.ts';
import { hasVoiceKey, readVoiceKey, saveVoiceKey } from '../agentKeys.ts';
import { createRealtime, REALTIME_VOICES } from './realtime.ts';
import { VOICE_CHANNELS as C } from './voiceIpc.ts';
import type { Neural } from './neural/neuralMain.ts';
import type { NeuralSpeakRequest } from '../../shared/neuralVoices.ts';

/** How long the canvas agent's stage tool waits for the page. */
const STAGE_TIMEOUT_MS = 15_000;
/** How long a change waits for the owner's yes before nothing is done. */
const GATE_TIMEOUT_MS = 120_000;
const MAX_KEY = 400;
const MAX_LOG_EVENTS = 500;

export interface VoiceMainDeps {
  window(): BrowserWindow | null;
  trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean;
  api: CanvasApi;
  tools: CanvasTool[];
  /** The app's data folder: call records go in its calls/ folder. */
  dataHome: string;
  demo: boolean;
  /** Hidden run: no sound. */
  silent?: boolean;
  /** The director's model; null when the app cannot reach Claude (the demo). */
  director: ((req: DirectorRequest) => Promise<DirectorAnswer>) | null;
  /** The built on-device listener, or null. */
  listenerPath: string | null;
  /** The running app bundle's Info.plist, to tell whether macOS will let the listener ask. */
  infoPlist: string | null;
  /** The demo's stand-in listener (AGENT_CANVAS_DEMO_LISTENER=1, the e2e run's): it says it is
      listening and hears nothing, so a test pushes what it "heard" down the real voice:heard channel. */
  fakeListener?: boolean;
  /** The stage off a call: the page keeps it (the AG-UI hub's request). */
  stage?: (tool: string, args: Record<string, unknown>) => Promise<ToolResult>;
  /** The local voices (neural/neuralMain.ts). */
  neural: Neural;
}

/** macOS ends a process that asks for speech recognition when its app does not say why. */
export function canAskForSpeech(infoPlist: string | null): boolean {
  if (infoPlist === null) return false;
  try { return readFileSync(infoPlist, 'utf8').includes('NSSpeechRecognitionUsageDescription'); } catch { return false; }
}

export const micState = (): MicState => {
  if (process.platform !== 'darwin') return 'granted';
  const s = systemPreferences.getMediaAccessStatus('microphone');
  return s === 'not-determined' ? 'not-asked' : s === 'granted' || s === 'denied' || s === 'restricted' ? s : 'unknown';
};

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown, max = 4096): string => {
  if (typeof v !== 'string' || v.length > max) throw new TypeError('expected a string');
  return v;
};
const realtimeOptions = (v: unknown): RealtimeOptions => {
  const voice = record(v).voice;
  return { voice: typeof voice === 'string' && (REALTIME_VOICES as readonly string[]).includes(voice) ? voice : DEFAULT_REALTIME_VOICE };
};

/** Asks macOS for the microphone the first time; after a no, opens its pane in System Settings. */
export async function askMic(): Promise<MicState> {
  if (process.platform !== 'darwin') return 'granted';
  if (micState() === 'not-asked') await systemPreferences.askForMediaAccess('microphone');
  else if (micState() === 'denied') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  return micState();
}

export function createVoiceMain(deps: VoiceMainDeps) {
  let callActive = false;
  const stageWaits = new Map<string, (r: ToolResult) => void>();
  const gateWaits = new Map<string, (a: GateAnswer) => void>();
  const tools = () => voiceTools(deps.tools);
  const realtime = createRealtime({ readKey: readVoiceKey, instructions: () => VOICE_INSTRUCTIONS, manner: VOICE_MANNER, tools });
  const callsDir = path.join(deps.dataHome, 'calls');
  let logFile: string | null = null;
  let listener: ChildProcess | null = null;
  const fakeListener = deps.demo && deps.fakeListener === true;
  const listenerReady = fakeListener || (deps.listenerPath !== null && existsSync(deps.listenerPath) && canAskForSpeech(deps.infoPlist));

  const send = (channel: string, payload: unknown): boolean => {
    const w = deps.window();
    if (w === null || w.isDestroyed()) return false;
    w.webContents.send(channel, payload);
    return true;
  };

  /** Waits for the page's answer to a pushed request, or the fallback once the time is up. */
  function ask<T>(waits: Map<string, (v: T) => void>, channel: string, payload: Record<string, unknown>, ms: number, fallback: T): Promise<T> {
    const id = randomUUID();
    if (!send(channel, { id, ...payload })) return Promise.resolve(fallback);
    return new Promise<T>((resolve) => {
      const timer = setTimeout(() => { waits.delete(id); resolve(fallback); }, ms);
      waits.set(id, (v) => { clearTimeout(timer); waits.delete(id); resolve(v); });
    });
  }

  /** The canvas agent's stage tools (server/voice/stageTools.ts) reach the page through this. */
  const voiceStage = (tool: string, args: Record<string, unknown>): Promise<ToolResult> => {
    if (!callActive) return deps.stage ? deps.stage(tool, args) : Promise.resolve({ text: 'No voice call is on: the stage shows only during a call. Use open_session to show a session.', isError: true });
    return ask(stageWaits, C.onStage, { tool, args }, STAGE_TIMEOUT_MS, { text: 'The stage did not answer.', isError: true });
  };

  /** On a call, a tool that changes things waits for the owner's yes; null lets it run. */
  const voiceGate = async (tool: string, args: Record<string, unknown>): Promise<string | null> => {
    if (!callActive) return null;
    const answer = await ask<GateAnswer>(gateWaits, C.onGate, { tool, args }, GATE_TIMEOUT_MS, { ok: false, reason: 'The owner did not answer, so nothing was done.' });
    return answer.ok ? null : answer.reason;
  };

  function stopListener(): void {
    if (listener === null) return;
    try { listener.stdin?.write('stop\n'); } catch { /* gone */ }
    const child = listener;
    listener = null;
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGTERM'); }, 800).unref();
  }

  function startListener(lang: string): void {
    stopListener();
    if (fakeListener) { send(C.onHeard, { type: 'state', state: 'listening' } satisfies HeardEvent); return; }
    if (!listenerReady || deps.listenerPath === null) {
      send(C.onHeard, { type: 'error', code: 'unavailable', reason: 'The on-device listener is not in this build.' } satisfies HeardEvent);
      return;
    }
    const child = spawn(deps.listenerPath, ['--lang', lang], { stdio: ['pipe', 'pipe', 'ignore'] });
    listener = child;
    child.stdin?.on('error', () => {});
    createInterface({ input: child.stdout! }).on('line', (line) => {
      try {
        const e = JSON.parse(line) as HeardEvent;
        if (listener === child) send(C.onHeard, e);
      } catch { /* not a line of ours */ }
    });
    child.on('exit', (code, signal) => {
      if (listener !== child) return;
      listener = null;
      // Ended by macOS (a missing permission string, a refusal at the system level).
      if (code !== 0) send(C.onHeard, { type: 'error', code: 'failed', reason: signal ? 'The listener was stopped by macOS.' : 'The listener stopped.' } satisfies HeardEvent);
    });
    child.on('error', (err) => send(C.onHeard, { type: 'error', code: 'failed', reason: err.message } satisfies HeardEvent));
  }

  const handlers: Record<string, (...args: unknown[]) => unknown> = {
    [C.status]: async (): Promise<VoiceStatus> => ({
      hasKey: deps.demo ? false : await hasVoiceKey().catch(() => false),
      listener: listenerReady,
      mic: deps.demo ? 'granted' : micState(),
      demo: deps.demo,
      silent: deps.silent === true,
    }),
    [C.setKey]: async (key: unknown) => {
      if (deps.demo) throw new Error('The demo keeps no keys.');
      if (key === null) return saveVoiceKey(null);
      const k = str(key, MAX_KEY).trim();
      if (!/^sk-[A-Za-z0-9_\-]{10,}$/.test(k)) throw new Error('That does not look like an OpenAI key (it starts with sk-).');
      return saveVoiceKey(k);
    },
    [C.askMic]: async (): Promise<MicState> => (deps.demo ? 'granted' : askMic()),
    [C.tools]: () => tools(),
    [C.instructions]: () => VOICE_INSTRUCTIONS,
    [C.prewarm]: (options: unknown) => { if (!deps.demo) realtime.prewarm(realtimeOptions(options)); },
    [C.connect]: (offer: unknown, options: unknown) => realtime.connect(str(offer, 200_000), realtimeOptions(options)),
    [C.runTool]: (name: unknown, args: unknown, confirmed: unknown) => runVoiceTool(deps.tools, deps.api, str(name, 100), record(args), confirmed === true),
    [C.direct]: async (req: unknown): Promise<DirectorAnswer> => {
      const r = record(req);
      const items = Array.isArray(r.items) ? r.items.slice(0, 200).map(record).map((i) => ({ key: String(i.key ?? ''), name: String(i.name ?? '').slice(0, 200), kind: String(i.kind ?? '') })) : [];
      const clauses = Array.isArray(r.clauses) ? r.clauses.slice(0, 20).map((c) => String(c).slice(0, 400)) : [];
      const request = { items, clauses, script: String(r.script ?? '').slice(-2000) };
      return deps.director ? deps.director(request) : { picks: clauses.map(() => null), ms: 0 };
    },
    [C.listen]: (cmd: unknown, lang: unknown) => {
      if (cmd === 'start') startListener(typeof lang === 'string' && /^[A-Za-z_-]{2,16}$/.test(lang) ? lang : 'en-US');
      else if (cmd === 'stop') stopListener();
      else if (fakeListener && cmd === 'resume') send(C.onHeard, { type: 'state', state: 'listening' } satisfies HeardEvent);
      else if (cmd === 'pause' || cmd === 'resume') { try { listener?.stdin?.write(`${cmd}\n`); } catch { /* gone */ } }
    },
    [C.logStart]: async (meta: unknown) => {
      await mkdir(callsDir, { recursive: true });
      const file = path.join(callsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
      logFile = file;
      await writeFile(file, `${JSON.stringify({ at: Date.now(), type: 'call_log', ...record(meta) })}\n`, { mode: 0o600 });
      return file;
    },
    [C.previewVoice]: async (voice: unknown, text: unknown) => {
      if (deps.demo) throw new Error('The demo has no OpenAI key to preview with.');
      return realtime.preview(realtimeOptions({ voice }).voice, str(text, 400));
    },
    [C.neuralStatus]: () => deps.neural.status(),
    [C.neuralDownload]: () => deps.neural.download(),
    [C.neuralRemove]: () => deps.neural.remove(),
    [C.neuralWarm]: (voice: unknown) => deps.neural.warm(voice),
    [C.neuralSpeak]: (req: unknown) => {
      const r = record(req);
      return deps.neural.speak({ text: str(r.text, 2000), voice: String(r.voice ?? '') as NeuralSpeakRequest['voice'], speed: Number(r.speed) || 1 });
    },
    [C.revealLogs]: async () => {
      await mkdir(callsDir, { recursive: true });
      await shell.openPath(callsDir);
    },
  };

  function register(): void {
    for (const [channel, fn] of Object.entries(handlers)) {
      ipcMain.handle(channel, (e, ...args: unknown[]) => {
        if (!deps.trusted(e)) throw new Error('refused');
        return fn(...args);
      });
    }
    ipcMain.on(C.setCallActive, (e, on: unknown) => {
      if (!deps.trusted(e)) return;
      callActive = on === true;
      if (!callActive) {
        // A call that ended leaves nothing waiting on it.
        for (const done of [...stageWaits.values()]) done({ text: 'The call ended.', isError: true });
        for (const done of [...gateWaits.values()]) done({ ok: false, reason: 'The call ended before the owner said yes, so nothing was done.' });
        stopListener();
      }
    });
    ipcMain.on(C.answerStage, (e, id: unknown, text: unknown, isError: unknown) => {
      if (!deps.trusted(e) || typeof id !== 'string') return;
      stageWaits.get(id)?.({ text: String(text ?? ''), isError: isError === true });
    });
    ipcMain.on(C.answerGate, (e, id: unknown, answer: unknown) => {
      if (!deps.trusted(e) || typeof id !== 'string') return;
      const a = record(answer);
      gateWaits.get(id)?.(a.ok === true ? { ok: true } : { ok: false, reason: String(a.reason ?? 'The owner said no, so nothing was done.').slice(0, 1000) });
    });
    ipcMain.on(C.log, (e, events: unknown) => {
      if (!deps.trusted(e) || logFile === null || !Array.isArray(events)) return;
      const lines = events.slice(0, MAX_LOG_EVENTS).map((ev) => JSON.stringify(record(ev) as CallLogEvent)).join('\n');
      if (lines) void appendFile(logFile, `${lines}\n`).catch(() => {});
    });
  }

  return { register, voiceStage, voiceGate, stop: stopListener };
}
