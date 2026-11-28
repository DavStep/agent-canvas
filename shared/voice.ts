// Voice calls with the canvas agent: what the page and the main process say to each other about
// them. The page reaches these as `window.canvasVoice` (electron/preload.cts); the main side is
// electron/voice/voiceMain.ts.
//
// Adapted from voicestage by snek-git, used with permission (the realtime key minting, the
// stage, the director and the write gate). See NOTICE.

import type { NeuralSpeakRequest, NeuralStatus } from './neuralVoices.ts';

/** speech: the canvas agent's own chat, heard with on-device speech recognition and answered with
    the Mac's voices (no extra key). realtime: an OpenAI realtime voice over WebRTC (needs a key). */
export type VoiceMode = 'speech' | 'realtime';

/** The microphone as macOS has it for this app. */
export type MicState = 'granted' | 'denied' | 'not-asked' | 'restricted' | 'unknown';

export interface VoiceStatus {
  /** An OpenAI key is in the Keychain for realtime calls (the key itself never leaves main). */
  hasKey: boolean;
  /** The on-device listener (electron/voice/listen.swift) was built and can run. */
  listener: boolean;
  mic: MicState;
  /** This run is the demo (no real agent): calls are scripted previews. */
  demo: boolean;
  /** A hidden run (AGENT_CANVAS_HIDDEN, the e2e tests): replies are paced but not spoken aloud. */
  silent?: boolean;
}

/** A function the realtime model may call: a canvas tool mirrored from server/agent/tools.ts, a
    stage tool, or one of the two silent ones. `write`: it changes things, so it is gated. */
export interface VoiceTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  write: boolean;
}

/** OpenAI's realtime voices, as Settings → Voice offers them. */
export const REALTIME_VOICES = ['cedar', 'marin', 'ash', 'echo', 'ballad', 'verse', 'sage', 'alloy', 'coral', 'shimmer'] as const;
/** The realtime voice when the owner has not picked one: cedar, the deepest and most composed of
    OpenAI's men (by its documented character: a warm, low, unhurried male voice; ash is brighter,
    echo flatter), for the butler's manner (server/voice/prompt.ts). */
export const DEFAULT_REALTIME_VOICE = 'cedar';

export interface RealtimeOptions {
  /** One of OpenAI's realtime voices. */
  voice: string;
}

/** What the on-device listener heard: a guess still changing, or a finished utterance. */
export type HeardEvent =
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  /** How loud the microphone is, 0 to 1, about 20 times a second while listening. */
  | { type: 'level'; level: number }
  | { type: 'state'; state: 'listening' | 'paused' | 'stopped' }
  | { type: 'error'; reason: string; code: 'denied' | 'unavailable' | 'failed' };

/** A stage command the canvas agent's MCP stage tools send to the page during a call. */
export interface StageCommand { id: string; tool: string; args: Record<string, unknown> }

/** The canvas agent asked to run a tool that changes things during a call: the page asks the
    owner and answers with their yes or no (web/src/voice/consent.ts). */
export interface GateRequest { id: string; tool: string; args: Record<string, unknown> }
export type GateAnswer = { ok: true } | { ok: false; reason: string };

/** Something on screen the director may light up as the voice speaks of it. */
export interface DirectorItem { key: string; name: string; kind: string }
export interface DirectorRequest {
  items: DirectorItem[];
  /** What the voice has said so far in this reply, for context. */
  script: string;
  /** The clauses to place, in order. */
  clauses: string[];
}
/** For each clause, the key of the item it is about, or null. */
export interface DirectorAnswer { picks: (string | null)[]; ms: number }

/** One line of a call's record (data/calls/<time>.jsonl): what was heard and said, each tool call
    and its result with timings, each director decision. */
export interface CallLogEvent { at: number; type: string; [key: string]: unknown }

export interface VoiceBridge {
  status(): Promise<VoiceStatus>;
  /** Saves (or with null, removes) the OpenAI key in the Keychain. */
  setKey(key: string | null): Promise<void>;
  /** Asks macOS for the microphone (a prompt the first time); answers the state after. */
  askMic(): Promise<MicState>;
  /** The realtime tools: the canvas agent's own, mirrored, plus the stage's. */
  tools(): Promise<VoiceTool[]>;
  /** The realtime session's instructions. */
  instructions(): Promise<string>;
  /** Mints a short-lived key ahead of a call, when the pointer reaches the call button. */
  prewarm(options: RealtimeOptions): Promise<void>;
  /** Mints a short-lived key (or takes the prewarmed one) and trades the page's WebRTC offer for
      the realtime model's answer. The key stays in the main process. */
  connect(offerSdp: string, options: RealtimeOptions): Promise<string>;
  /** Runs a canvas tool for the realtime voice: the same handler the canvas agent's MCP server
      calls. A tool that changes things runs only with `confirmed` (the page's write gate). */
  runTool(name: string, args: Record<string, unknown>, confirmed: boolean): Promise<{ text: string; isError: boolean }>;
  /** A call started or ended: while one is on, the canvas agent's stage tools reach the page and
      its tools that change things wait for the owner's yes. */
  setCallActive(active: boolean): void;
  onStage(cb: (cmd: StageCommand) => void): () => void;
  answerStage(id: string, text: string, isError: boolean): void;
  onGate(cb: (req: GateRequest) => void): () => void;
  answerGate(id: string, answer: GateAnswer): void;
  /** The director's model upgrade: a small fast Claude model picks what each clause is about. */
  direct(req: DirectorRequest): Promise<DirectorAnswer>;
  /** The on-device listener. */
  listen(cmd: 'start' | 'pause' | 'resume' | 'stop', lang?: string): Promise<void>;
  onHeard(cb: (e: HeardEvent) => void): () => void;
  /** Starts a call's record; answers its file. */
  logStart(meta: Record<string, unknown>): Promise<string>;
  log(events: CallLogEvent[]): void;
  /** Opens the call log folder in Finder (Settings → Developer). */
  revealLogs(): Promise<void>;
  /** Settings → Voice's Preview: `text` spoken in a realtime voice, in the call's manner, with the
      saved key (OpenAI's speech endpoint); answers the audio as a data URL. */
  previewVoice(voice: string, text: string): Promise<string>;
  /** The local voices (shared/neuralVoices.ts): downloaded or not, and the download's progress. */
  neuralStatus(): Promise<NeuralStatus>;
  /** Downloads them (resuming an earlier try); resolves when done or failed. */
  neuralDownload(): Promise<NeuralStatus>;
  /** Deletes the downloaded voices. */
  neuralRemove(): Promise<NeuralStatus>;
  /** Loads the model and a voice ahead of speech; false when they are not downloaded. */
  neuralWarm(voice: string): Promise<boolean>;
  /** One piece of a reply in a local voice: mono samples at NEURAL_SAMPLE_RATE. */
  neuralSpeak(req: NeuralSpeakRequest): Promise<Float32Array>;
  onNeural(cb: (s: NeuralStatus) => void): () => void;
}

/** Tools that end the voice's turn without a spoken reply. */
export const WAIT_TOOL = 'wait_for_user';
export const END_CALL_TOOL = 'end_call';
export const SILENT_TOOLS: readonly string[] = [WAIT_TOOL, END_CALL_TOOL];

/** The stage's tools, the same for the realtime voice and the canvas agent's MCP server. */
export const STAGE_TOOL_NAMES = ['point_at', 'show_card', 'pin_card', 'clear_stage', 'read_stage'] as const;
export type StageToolName = (typeof STAGE_TOOL_NAMES)[number];
export const isStageTool = (name: string): name is StageToolName => (STAGE_TOOL_NAMES as readonly string[]).includes(name);

/** A spoken turn sent to the canvas agent's chat starts with this mark (server/agent/prompt.ts). */
export const VOICE_MARK = '🎙';
/** A finished realtime call's record, handed to the canvas agent's chat. */
export const CALL_RECORD_MARK = '🎙 Voice call record';

/** Sent once when a realtime line opens: the canvas as it stands. */
export const callContext = (overview: string, now: Date): string =>
  `The canvas now (JSON from canvas_overview): ${overview}\nToday is ${now.toDateString()}, ${now.toTimeString().slice(0, 5)}.`;

/** The voice speaks first, so the owner knows the line is open. */
export const GREETING = 'The call just connected. Greet the owner in at most five words, then wait.';
