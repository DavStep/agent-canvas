// What every kind of call line looks like to the call (call.ts): the realtime voice, speech mode
// over the canvas agent's own chat, and the scripted preview all have this shape.
//
// Adapted from voicestage by snek-git, used with permission (web/js/realtime.js and textmode.js,
// "the same shape as a voice session"). See NOTICE.

export type Phase = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'acting';

export interface LineHandlers {
  onPhase(p: Phase): void;
  /** What the owner is saying; `done` once the utterance is finished. */
  onHeard(text: string, done: boolean): void;
  /** What has been heard of the agent's reply so far, whole words, at speaking pace. */
  onSaid(text: string): void;
  /** The reply's text ahead of the audio (the director reads it); `final` once all is in. */
  onScript?(text: string, final: boolean): void;
  /** A tool the voice called; resolves the text that goes back to it. */
  onTool(name: string, args: Record<string, unknown>): Promise<string>;
  onError(message: string): void;
  /** The line went away by itself: the call ends, saying why. */
  onDropped?(reason: string): void;
  onStep?(step: string, ms: number): void;
  onConnected?(ms: number): void;
  onEvent?(direction: 'in' | 'out', event: Record<string, unknown>): void;
}

export interface VoiceLine {
  kind: 'realtime' | 'speech' | 'preview';
  stop(): void;
  setMuted(muted: boolean): void;
  /** A typed question: the owner's turn. */
  ask(text: string): void;
  /** A note the voice should bring up at the next quiet moment. */
  notify(text: string): void;
  /** Context the voice should know, never answered. */
  note(text: string): void;
  /** Runs once what is being said has been heard (end_call after the goodbye). */
  afterSpeech(done: () => void): void;
  /** The owner cut in: stop talking. */
  stopSpeaking(): void;
  /** Speech mode only: say this aloud as the app (the write gate's question). */
  announce?(text: string): Promise<void>;
}
