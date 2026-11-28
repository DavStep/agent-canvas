// What the owner is saying, as the call composer shows it during a realtime call. Realtime's own
// transcript of the owner only comes once they stop talking (its voice detection commits the
// audio, then transcribes it), so on its own the composer stays empty while they speak. When this
// Mac has the on-device listener (electron/voice/listen.swift), it runs beside the realtime line
// for the words alone: its guesses stream into the composer as the owner speaks, and realtime's
// finished text replaces them (it is what the model heard). Without the listener, realtime's
// transcript shows as it comes.
//
// The listener has no echo cancellation, so it is held (paused) while the agent's voice plays or
// the microphone is muted, and never shows the agent's own words.
import type { HeardEvent, VoiceBridge } from '../../../shared/voice.ts';
import { endDictation } from '../chat/dictation.ts';

export interface HeardLine {
  /** Realtime's voice detection heard the owner start. */
  speechStarted(): void;
  /** Realtime's transcript of the owner so far, or finished. */
  transcript(text: string, done: boolean): void;
  /** Held while the agent's voice plays or the microphone is muted. */
  hold(on: boolean): void;
  stop(): void;
}

export function heardLine(onHeard: (text: string, done: boolean) => void, listener: { bridge: VoiceBridge; lang: string } | null): HeardLine {
  let live = listener !== null;
  let held = false;
  /** After a restart, guesses at the old utterance can still be on their way: none is shown until
      the listener says it is listening afresh. */
  let waiting = false;
  /** The listener's words are on the line for the utterance under way. */
  let shown = false;
  let stopped = false;
  const listen = (cmd: 'start' | 'pause' | 'resume' | 'stop') => { void listener?.bridge.listen(cmd, listener.lang).catch(() => {}); };

  let off = () => {};
  if (listener) {
    // One listener: a chat's dictation gives it up to the call.
    endDictation();
    off = listener.bridge.onHeard((e: HeardEvent) => {
      if (stopped || !live) return;
      if (e.type === 'partial') {
        if (held || waiting || !e.text.trim()) return;
        shown = true;
        onHeard(e.text, false);
      } else if (e.type === 'state' && e.state === 'listening') waiting = false;
      // A listener that cannot hear (no permission, no recogniser) leaves the words to realtime.
      else if (e.type === 'error') { live = false; shown = false; }
    });
    listen('start');
  }

  const restart = () => {
    if (held) return;
    listen('pause');
    listen('resume');
    waiting = true;
  };

  return {
    speechStarted() {
      if (!shown) onHeard('', false);
    },
    transcript(text, done) {
      if (!done) {
        // The listener's guess is ahead of realtime's, which is built up after the fact.
        if (live && shown) return;
        onHeard(text, false);
        return;
      }
      onHeard(text, true);
      shown = false;
      if (live) restart();
    },
    hold(on) {
      if (on === held || !live) { held = on; return; }
      held = on;
      listen(on ? 'pause' : 'resume');
      if (!on) waiting = true;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      off();
      if (listener) listen('stop');
    },
  };
}
