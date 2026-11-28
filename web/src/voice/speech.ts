// Speech mode: a call with the canvas agent's own chat, the same agent with the same tools, heard
// with on-device speech recognition and answered with the Mac's voices. Nothing extra to set up:
// no key. Each finished utterance goes to the agent's chat as a spoken turn (🎙, see server/agent/
// prompt.ts), so the call is a thread in the agent's history; each reply is read aloud as it
// lands, in a local neural voice (neuralSpeaker.ts) or, on the Mac system engine or when the local
// voices are not downloaded or fail, in the Mac's own. While it speaks, listening pauses, so it
// never hears itself; one reply is said at a time.
//
// Adapted from voicestage by snek-git, used with permission (web/js/textmode.js). See NOTICE.
import { setMicLevel } from './micLevel.ts';
import { BUTLER_DELIVERY, butlerVoice, isNovelty, PICKED_DELIVERY } from './voices.ts';
import { endDictation } from '../chat/dictation.ts';
import type { ChatState } from '../../../shared/chat.ts';
import { VOICE_MARK, type HeardEvent, type VoiceBridge } from '../../../shared/voice.ts';
import type { LineHandlers, VoiceLine } from './line.ts';
import { SPOKEN_CHARS_PER_SECOND } from './realtime.ts';
import { speakNeural } from './neuralSpeaker.ts';
import type { NeuralStatus, NeuralVoiceId } from '../../../shared/neuralVoices.ts';
import type { SpeechEngine } from './settings.ts';

/** The canvas agent's chat, as the call needs it. */
export interface AgentChat {
  /** The conversation the call talks in, or null before the first message starts one. */
  current(): string | null;
  /** Starts a conversation with its first message; resolves its id. */
  start(text: string): Promise<string>;
  send(id: string, text: string): Promise<void>;
  interrupt(id: string): Promise<void>;
  /** The chat's state as it changes (null while it opens). */
  watch(id: string, cb: (state: ChatState | null) => void): () => void;
}

export type ListenWith = 'listener' | 'web' | 'none';

/** The page's own speech recognition (Chromium's), as much of it as is used here. */
interface WebRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean } & ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}

export interface SpeechOptions {
  listenWith: ListenWith;
  /** A speech synthesis voice's name; '' for the system's default for the language. */
  voice: string;
  lang: string;
  /** Muted speech: replies still come out at speaking pace (tests, or no audio out). */
  silent?: boolean;
  /** Called with every finished utterance first; true when it was an answer to the write gate
      and must not go to the agent as a new turn. */
  intercept(text: string): boolean;
  /** The app's own first words, so the owner knows the line is open. */
  greeting: string;
  /** The local voices unless 'system' (or they are not there yet). */
  engine?: SpeechEngine;
  neuralVoice?: NeuralVoiceId;
  /** 1 is the voice's own pace. */
  speed?: number;
  /** 0 to 1. */
  volume?: number;
}

/** A reply as it should sound: no markdown, no code, no bare links or ids. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Sentences, so the browser's synthesis (which stops on long utterances) gets short ones. */
export function sentences(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

/** The voice to speak with and how: the one the owner named, at its usual pace; else the butler
    (voices.ts), unhurried and a little low, when the call is in English; else a local one for
    the language. */
export function speakingVoice(name: string, lang: string): { voice: SpeechSynthesisVoice | null; rate: number; pitch: number } {
  if (typeof speechSynthesis === 'undefined') return { voice: null, ...PICKED_DELIVERY };
  const voices = speechSynthesis.getVoices();
  const named = name ? voices.find((v) => v.name === name && !isNovelty(v)) : undefined;
  if (named) return { voice: named, ...PICKED_DELIVERY };
  const butler = /^en\b/i.test(lang) ? butlerVoice(voices) : null;
  if (butler) return { voice: butler, ...BUTLER_DELIVERY };
  const usable = voices.filter((v) => v.localService && !isNovelty(v));
  const local = usable.find((v) => v.lang === lang) ?? usable.find((v) => v.lang.startsWith(lang.slice(0, 2))) ?? null;
  return { voice: local, ...PICKED_DELIVERY };
}

export async function startSpeech(bridge: VoiceBridge | null, chat: AgentChat, handlers: LineHandlers, options: SpeechOptions): Promise<VoiceLine> {
  handlers.onPhase('connecting');
  const started = performance.now();
  let stopped = false;
  let muted = false;
  let speaking: { cancel(): void } | null = null;
  const queue: string[] = [];
  let whenQuiet: (() => void) | null = null;
  let chatId: string | null = chat.current();
  let unwatch: (() => void) | null = null;
  const spoken = new Set<string>();
  let waitingReply = false;
  let running = false;

  // ---- the local voices ----

  const wantNeural = options.engine !== 'system' && !options.silent && bridge !== null && typeof bridge.neuralSpeak === 'function' && typeof bridge.onNeural === 'function' && typeof bridge.neuralStatus === 'function';
  let neural: NeuralStatus['state'] | 'broken' = 'absent';
  let offNeural: (() => void) | null = null;
  if (wantNeural) {
    offNeural = bridge!.onNeural((st) => { if (neural !== 'broken') neural = st.state; });
    const st = await bridge!.neuralStatus().catch(() => null);
    neural = st?.state ?? 'error';
    // First use: the voices download in the background while the Mac's voice speaks.
    if (neural === 'absent') void bridge!.neuralDownload().catch(() => {});
    if (neural === 'ready') void bridge!.neuralWarm(options.neuralVoice ?? 'butler').catch(() => {});
  }
  const speed = options.speed ?? 1;
  const volume = options.volume ?? 1;

  // ---- listening ----

  let listening = options.listenWith;
  let paused = false;
  const w = window as unknown as { SpeechRecognition?: new () => WebRecognition; webkitSpeechRecognition?: new () => WebRecognition };
  const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  let web: WebRecognition | null = null;
  let offHeard: (() => void) | null = null;

  const giveUpListening = (reason: string) => {
    if (listening === 'none') return;
    listening = 'none';
    web?.abort();
    web = null;
    void bridge?.listen('stop');
    handlers.onError(`${reason} Type your questions below instead.`);
  };
  const pauseListening = (pause: boolean) => {
    paused = pause;
    if (pause || muted) setMicLevel(0);
    if (listening === 'listener') void bridge?.listen(pause || muted ? 'pause' : 'resume');
    else if (listening === 'web' && web) {
      if (pause || muted) web.abort();
      else safeStart();
    }
  };
  const safeStart = () => { try { web?.start(); } catch { /* already listening */ } };

  const finished = (text: string) => {
    const said = text.trim();
    if (!said || stopped) return;
    handlers.onHeard(said, true);
    if (options.intercept(said)) return;
    void turn(said);
  };

  if (listening === 'listener' && bridge) {
    // One listener: a chat's dictation gives it up to the call.
    endDictation();
    offHeard = bridge.onHeard((e: HeardEvent) => {
      if (stopped) return;
      if (e.type === 'partial') { if (!paused && !muted) handlers.onHeard(e.text, false); }
      else if (e.type === 'final') { if (!paused && !muted) finished(e.text); }
      else if (e.type === 'level') setMicLevel(paused || muted ? 0 : e.level);
      else if (e.type === 'error') giveUpListening(e.reason);
    });
    await bridge.listen('start', options.lang);
  } else if (listening === 'web' && Recognition) {
    web = new Recognition();
    web.continuous = true;
    web.interimResults = true;
    web.lang = options.lang;
    web.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) finished(r[0]!.transcript);
        else interim += r[0]!.transcript;
      }
      if (interim) handlers.onHeard(interim, false);
    };
    web.onend = () => { if (!paused && !muted && !stopped && listening === 'web') safeStart(); };
    web.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      giveUpListening(e.error === 'not-allowed' ? 'The microphone is not allowed.' : 'Speech recognition is not available in this build.');
    };
    safeStart();
  } else listening = 'none';

  // ---- speaking ----

  const say = (text: string): Promise<void> => new Promise((resolve) => {
    const plain = speakable(text);
    handlers.onSaid('');
    if (!plain || stopped) return resolve();
    // The whole reply is known before a word is said: the director can place every highlight now.
    handlers.onScript?.(plain, true);
    handlers.onPhase('speaking');
    pauseListening(true);
    let revealed = 0;
    const reveal = (upTo: number) => {
      const end = upTo >= plain.length ? plain.length : Math.max(revealed, plain.lastIndexOf(' ', upTo));
      if (end <= revealed) return;
      revealed = end;
      handlers.onSaid(plain.slice(0, revealed));
    };
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(timer);
      speaking = null;
      reveal(plain.length);
      resolve();
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    /** The Mac's voice, from `from` on (all of it, or what a failed local voice left). */
    const system = (from: number) => {
      const { voice, rate, pitch } = speakingVoice(options.voice, options.lang);
      const rest = plain.slice(from);
      const parts = sentences(rest);
      if (parts.length === 0) return finish();
      let offset = 0;
      let left = parts.length;
      for (const part of parts) {
        const at = from + rest.indexOf(part, offset);
        offset = at - from + part.length;
        const u = new SpeechSynthesisUtterance(part);
        if (voice) u.voice = voice;
        u.lang = voice?.lang ?? options.lang;
        u.rate = rate * speed;
        u.pitch = pitch;
        u.volume = volume;
        u.onboundary = (e) => reveal(at + e.charIndex + (e.charLength ?? 0));
        u.onend = u.onerror = () => { reveal(at + part.length); if (--left === 0) finish(); };
        speechSynthesis.speak(u);
      }
      speaking = { cancel: () => { speechSynthesis.cancel(); finish(); } };
    };
    const hasSystem = typeof speechSynthesis !== 'undefined';
    if (!options.silent && wantNeural && neural === 'ready') {
      const asked = performance.now();
      const s = speakNeural(bridge!, plain, {
        voice: options.neuralVoice ?? 'butler', speed, volume, onReveal: reveal,
        onFirstAudio: (ms) => handlers.onEvent?.('out', { type: 'voice.first_audio', engine: 'neural', ms }),
      });
      speaking = { cancel: () => { s.cancel(); finish(); } };
      void s.done.then((o) => {
        if (o.kind === 'done') finish();
        else if (o.kind === 'failed' && !done && !stopped) {
          // The local voice failed: the Mac's says the rest, and the rest of this call.
          neural = 'broken';
          handlers.onEvent?.('out', { type: 'voice.neural_failed', error: o.error, ms: Math.round(performance.now() - asked) });
          if (hasSystem) system(o.from);
          else finish();
        }
      });
    } else if (!options.silent && hasSystem) {
      system(0);
    } else {
      // No audio: the words still come out at speaking pace, so captions and the director behave the same.
      const at = performance.now();
      timer = setInterval(() => {
        const upTo = ((performance.now() - at) / 1000) * SPOKEN_CHARS_PER_SECOND;
        reveal(upTo);
        if (upTo >= plain.length) finish();
      }, 100);
      speaking = { cancel: finish };
    }
  });

  // One reader at a time; what is queued while it reads is read in turn.
  let draining: Promise<void> | null = null;
  const drain = (): Promise<void> => draining ??= (async () => {
    while (queue.length > 0 && !stopped) await say(queue.shift()!);
    if (stopped) return;
    pauseListening(false);
    handlers.onPhase(running ? 'thinking' : 'listening');
    if (!running && whenQuiet) {
      const done = whenQuiet;
      whenQuiet = null;
      done();
    }
  })().finally(() => { draining = null; });

  // ---- the agent's chat ----

  /** `fresh`: a conversation this call started, whose every reply is read out. */
  const follow = (id: string, fresh: boolean) => {
    unwatch?.();
    let primed = fresh;
    unwatch = chat.watch(id, (state) => {
      if (!state || stopped) return;
      // What was in the chat before the call is not read out.
      if (!primed) {
        primed = true;
        for (const it of state.items) if (it.kind === 'assistant') spoken.add(it.id);
      }
      const wasRunning = running;
      running = state.turn === 'running';
      const items = state.items;
      for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        if (it.kind !== 'assistant' || spoken.has(it.id) || it.commentary) continue;
        // Spoken once it is complete: no longer streaming, or followed by something else.
        const complete = !it.streaming || i < items.length - 1 || !running;
        if (!complete || !it.text.trim()) continue;
        spoken.add(it.id);
        if (waitingReply || running || wasRunning) queue.push(it.text);
      }
      const tool = [...items].reverse().find((it) => it.kind === 'tool');
      if (!speaking && queue.length === 0) handlers.onPhase(running ? (tool?.kind === 'tool' && tool.status === 'running' ? 'acting' : 'thinking') : 'listening');
      if (queue.length > 0) void drain();
      if (!running && wasRunning) {
        waitingReply = false;
        if (queue.length === 0 && !draining) void drain();
      }
    });
  };
  if (chatId) follow(chatId, false);

  const turn = async (text: string) => {
    // A new question is the owner's turn: whatever is being said stops.
    cut();
    waitingReply = true;
    handlers.onPhase('thinking');
    const message = `${VOICE_MARK} ${text}`;
    try {
      if (chatId) await chat.send(chatId, message);
      else {
        chatId = await chat.start(message);
        follow(chatId, true);
      }
    } catch (e) {
      waitingReply = false;
      handlers.onError(`The canvas agent did not get that: ${e instanceof Error ? e.message : String(e)}`);
      handlers.onPhase('listening');
    }
  };

  const cut = () => {
    queue.length = 0;
    speaking?.cancel();
  };

  handlers.onStep?.('line', Math.round(performance.now() - started));
  handlers.onConnected?.(Math.round(performance.now() - started));
  handlers.onPhase('listening');
  queue.push(options.greeting);
  void drain();

  return {
    kind: 'speech',
    stop: () => {
      stopped = true;
      cut();
      unwatch?.();
      offHeard?.();
      offNeural?.();
      web?.abort();
      web = null;
      if (listening === 'listener') void bridge?.listen('stop');
      setMicLevel(0);
      if (running && chatId) void chat.interrupt(chatId).catch(() => {});
    },
    setMuted: (m) => {
      muted = m;
      pauseListening(paused);
    },
    ask: (text) => { handlers.onHeard(text, true); if (!options.intercept(text)) void turn(text); },
    notify: (text) => { queue.push(text); void drain(); },
    note: () => { /* the agent's chat keeps its own context */ },
    afterSpeech: (done) => {
      if (speaking || queue.length > 0 || running) whenQuiet = done;
      else done();
    },
    stopSpeaking: cut,
    announce: (text) => { queue.push(text); return drain(); },
  };
}
