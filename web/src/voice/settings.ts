// The owner's voice call settings (Settings → Voice), kept in this window's storage. The OpenAI key
// is not here: it lives in the Keychain (electron/agentKeys.ts), and the page only learns whether
// there is one.
import { useSyncExternalStore } from 'react';
import { DEFAULT_REALTIME_VOICE, REALTIME_VOICES, type VoiceMode } from '../../../shared/voice.ts';
import { DEFAULT_NEURAL_VOICE, NEURAL_VOICES, SPEED_MAX, SPEED_MIN, type NeuralVoiceId } from '../../../shared/neuralVoices.ts';

export type CallStyle = 'letters' | 'dots';
/** What speaks a Speech call's replies: the local neural voices (the default since 0.2.15), or
    the Mac's own. A realtime call speaks with OpenAI's. */
export type SpeechEngine = 'neural' | 'system';
export interface VoiceSettings {
  /** Realtime only when a key is saved; speech otherwise. */
  mode: VoiceMode;
  /** A speech synthesis voice's name; '' for the default, the best British man installed
      (voices.ts), and the system's pick when there is none. */
  speechVoice: string;
  speechEngine: SpeechEngine;
  /** One of the local voices (shared/neuralVoices.ts). */
  neuralVoice: NeuralVoiceId;
  /** How fast replies are spoken, 1 as the voice's own pace: Kokoro's speed and the Mac voices'
      rate, both native (nothing is time-stretched or pitch-shifted). */
  speed: number;
  /** 0 to 1. */
  volume: number;
  /** One of the realtime voices; '' for the default (DEFAULT_REALTIME_VOICE). */
  realtimeVoice: string;
  /** The call's avatar: the pixel globe (voicestage's camouflage disc, the default since 0.2.2) or
      the globe of letters. */
  style: CallStyle;
  /** Ask the small fast model what is being talked about, besides matching names. */
  directorModel: boolean;
  /** Settings → Developer: show the call's tool log in the call layer. */
  toolLog: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  mode: 'speech', speechVoice: '', speechEngine: 'neural', neuralVoice: DEFAULT_NEURAL_VOICE, speed: 1, volume: 1,
  realtimeVoice: '', style: 'dots', directorModel: true, toolLog: false,
};
const clamp = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const KEY = 'agent-canvas:voice';
/** Saved with every save since 0.2.8, when '' became the realtime default: before it, every save
    stored the default then, 'marin', as though picked. */
const VOICES_MARK = 3;

/** The realtime voice a call uses. */
export const realtimeVoiceOf = (s: Pick<VoiceSettings, 'realtimeVoice'>): string =>
  (REALTIME_VOICES as readonly string[]).includes(s.realtimeVoice) ? s.realtimeVoice : DEFAULT_REALTIME_VOICE;

export function parseVoiceSettings(text: string | null): VoiceSettings {
  if (!text) return DEFAULT_VOICE_SETTINGS;
  try {
    const v = JSON.parse(text) as Partial<VoiceSettings> & { voices?: number };
    const realtimeVoice = typeof v.realtimeVoice === 'string' ? v.realtimeVoice : '';
    return {
      mode: v.mode === 'realtime' ? 'realtime' : 'speech',
      speechVoice: typeof v.speechVoice === 'string' ? v.speechVoice : '',
      speechEngine: v.speechEngine === 'system' ? 'system' : 'neural',
      neuralVoice: NEURAL_VOICES.some((x) => x.id === v.neuralVoice) ? v.neuralVoice! : DEFAULT_NEURAL_VOICE,
      speed: clamp(v.speed, SPEED_MIN, SPEED_MAX, 1),
      volume: clamp(v.volume, 0, 1, 1),
      // The old default moves to the new one; a voice picked since keeps.
      realtimeVoice: realtimeVoice === 'marin' && v.voices !== VOICES_MARK ? '' : realtimeVoice,
      // Before 0.2.2 every save stored the letters, then the default: only a choice made since
      // (marked look: 2) keeps them.
      style: v.style === 'letters' && (v as { look?: number }).look === 2 ? 'letters' : 'dots',
      directorModel: v.directorModel !== false,
      toolLog: v.toolLog === true,
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

let current: VoiceSettings = parseVoiceSettings((() => { try { return globalThis.localStorage?.getItem(KEY) ?? null; } catch { return null; } })());
const listeners = new Set<() => void>();

export const voiceSettings = (): VoiceSettings => current;

export function saveVoiceSettings(patch: Partial<VoiceSettings>): void {
  current = { ...current, ...patch };
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify({ ...current, look: 2, voices: VOICES_MARK })); } catch { /* not kept */ }
  listeners.forEach((l) => l());
}

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, voiceSettings);
}
