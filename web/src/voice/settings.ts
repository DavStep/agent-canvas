// The owner's voice call settings (Settings → Voice), kept in this window's storage. The OpenAI key
// is not here: it lives in the Keychain (electron/agentKeys.ts), and the page only learns whether
// there is one.
import { useSyncExternalStore } from 'react';
import type { VoiceMode } from '../../../shared/voice.ts';

export type CallStyle = 'letters' | 'dots';
export interface VoiceSettings {
  /** Realtime only when a key is saved; speech otherwise. */
  mode: VoiceMode;
  /** A speech synthesis voice's name; '' for the system's pick for the language. */
  speechVoice: string;
  realtimeVoice: string;
  /** The call's avatar: the globe of letters, or the disc of camouflage dots. */
  style: CallStyle;
  /** Ask the small fast model what is being talked about, besides matching names. */
  directorModel: boolean;
  /** Settings → Developer: show the call's tool log in the call layer. */
  toolLog: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { mode: 'speech', speechVoice: '', realtimeVoice: 'marin', style: 'letters', directorModel: true, toolLog: false };
const KEY = 'agent-canvas:voice';

export function parseVoiceSettings(text: string | null): VoiceSettings {
  if (!text) return DEFAULT_VOICE_SETTINGS;
  try {
    const v = JSON.parse(text) as Partial<VoiceSettings>;
    return {
      mode: v.mode === 'realtime' ? 'realtime' : 'speech',
      speechVoice: typeof v.speechVoice === 'string' ? v.speechVoice : '',
      realtimeVoice: typeof v.realtimeVoice === 'string' && v.realtimeVoice ? v.realtimeVoice : 'marin',
      style: v.style === 'dots' ? 'dots' : 'letters',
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
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(current)); } catch { /* not kept */ }
  listeners.forEach((l) => l());
}

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, voiceSettings);
}
