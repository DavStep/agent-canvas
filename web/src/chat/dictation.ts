// Dictation into a chat's composer: the on-device listener (electron/voice/listen.swift) hears
// the owner and its words go into the field, a guess as it changes and the finished words after a
// short silence. The composer's glow follows the microphone's level while it listens.
//
// There is one listener, shared with a speech-mode call, so one dictation at a time: starting
// one ends any other, and a call ends dictation before it starts listening (voice/speech.ts).
import type { HeardEvent } from '../../../shared/voice.ts';
import { setMicLevel } from '../voice/micLevel.ts';

export interface DictationHandlers {
  /** What has been heard of the current utterance so far; '' when a new one starts. */
  onPartial(text: string): void;
  /** A finished utterance. */
  onFinal(text: string): void;
  /** Listening ended: stopped, or failed with a reason. */
  onEnd(reason: string | null): void;
}

let current: { stop(reason: string | null): void } | null = null;

/** Ends the dictation that is on, if any (a call is about to use the listener). */
export function endDictation(): void {
  current?.stop(null);
}

/** Whether this Mac can dictate: the listener is in the build and may ask for the microphone. */
export async function canDictate(): Promise<boolean> {
  const bridge = window.canvasVoice;
  if (!bridge) return false;
  try { return (await bridge.status()).listener; } catch { return false; }
}

/** Starts dictating; returns the stop. */
export function startDictation(h: DictationHandlers, lang = navigator.language || 'en-US'): () => void {
  endDictation();
  const bridge = window.canvasVoice;
  if (!bridge) { h.onEnd('Dictation is not available here.'); return () => {}; }
  let done = false;
  const off = bridge.onHeard((e: HeardEvent) => {
    if (done) return;
    if (e.type === 'partial') h.onPartial(e.text);
    else if (e.type === 'final') h.onFinal(e.text);
    else if (e.type === 'level') setMicLevel(e.level);
    else if (e.type === 'error') me.stop(e.reason);
    else if (e.type === 'state' && e.state === 'stopped') me.stop(null);
  });
  const me = {
    stop(reason: string | null) {
      if (done) return;
      done = true;
      off();
      if (current === me) current = null;
      void bridge.listen('stop').catch(() => {});
      setMicLevel(0);
      h.onEnd(reason);
    },
  };
  current = me;
  bridge.listen('start', /^[A-Za-z_-]{2,16}$/.test(lang) ? lang : 'en-US').catch((err: unknown) => me.stop(err instanceof Error ? err.message : 'Dictation could not start.'));
  return () => me.stop(null);
}

/** The field's text with an utterance added after what was there before it. */
export function withSpoken(before: string, spoken: string): string {
  const said = spoken.trim();
  if (!said) return before;
  if (!before.trim()) return said;
  return /\s$/.test(before) ? `${before}${said}` : `${before} ${said}`;
}
