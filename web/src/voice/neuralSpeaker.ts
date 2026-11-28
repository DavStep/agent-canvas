// Speaks a reply in a local neural voice (shared/neuralVoices.ts): cut into pieces, the first
// short so the voice starts at once, each made by the helper process while the one before plays,
// and played back to back through one AudioContext. Only one reply plays at a time: starting one
// stops any other (no overlapping voices). The words are revealed as they are said, in step with
// the audio.
import { NEURAL_SAMPLE_RATE, speechChunks, type NeuralVoiceId, type SpeechChunk } from '../../../shared/neuralVoices.ts';
import type { VoiceBridge } from '../../../shared/voice.ts';

export interface NeuralSpeakOptions {
  voice: NeuralVoiceId;
  speed: number;
  /** 0 to 1. */
  volume: number;
  /** Called with how far into the text has been said. */
  onReveal?: (upTo: number) => void;
  /** Called when the first sound starts, with the time since the call (ms). */
  onFirstAudio?: (ms: number) => void;
}

/** How it ended: all said; cut short; or failed at `from` (the rest is the caller's to say). */
export type NeuralOutcome = { kind: 'done' } | { kind: 'cancelled' } | { kind: 'failed'; from: number; error: string };

export interface NeuralSpeech { done: Promise<NeuralOutcome>; cancel(): void }

let context: AudioContext | null = null;
let current: NeuralSpeech | null = null;

function audio(): AudioContext {
  if (!context || context.state === 'closed') context = new AudioContext({ latencyHint: 'interactive' });
  if (context.state === 'suspended') void context.resume();
  return context;
}

/** Stops whatever local voice is speaking (a new reply, a hang-up, Preview pressed again). */
export function stopNeural(): void { current?.cancel(); }

/** How many pieces are asked for ahead of the one playing. */
const AHEAD = 2;

export function speakNeural(bridge: Pick<VoiceBridge, 'neuralSpeak'>, text: string, opts: NeuralSpeakOptions): NeuralSpeech {
  current?.cancel();
  const asked = performance.now();
  const chunks = speechChunks(text);
  const ctx = audio();
  const gain = ctx.createGain();
  gain.gain.value = Math.max(0, Math.min(1, opts.volume));
  gain.connect(ctx.destination);
  const sources: AudioBufferSourceNode[] = [];
  let cancelled = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let finish: (o: NeuralOutcome) => void = () => {};
  const done = new Promise<NeuralOutcome>((r) => { finish = r; });

  /** When each piece plays, for revealing its words: [start, end) in the context's time. */
  const playing: { chunk: SpeechChunk; from: number; to: number }[] = [];
  const reveal = () => {
    const now = ctx.currentTime;
    let upTo = 0;
    for (const p of playing) {
      if (now >= p.to) upTo = p.chunk.end;
      else if (now >= p.from) upTo = Math.max(upTo, p.chunk.start + Math.floor((p.chunk.end - p.chunk.start) * ((now - p.from) / (p.to - p.from))));
    }
    if (upTo > 0) opts.onReveal?.(upTo);
  };

  const stop = (outcome: NeuralOutcome) => {
    if (timer) { clearInterval(timer); timer = null; }
    for (const s of sources) { try { s.stop(); } catch { /* not started */ } }
    gain.disconnect();
    if (current === self) current = null;
    finish(outcome);
  };

  const self: NeuralSpeech = {
    done,
    cancel: () => { if (!cancelled) { cancelled = true; stop({ kind: 'cancelled' }); } },
  };
  current = self;

  void (async () => {
    // Pieces are asked for in order, a few ahead; the helper makes them one at a time.
    const pending: Promise<Float32Array>[] = [];
    const ask = (i: number) => { if (i < chunks.length && !pending[i]) pending[i] = bridge.neuralSpeak({ text: chunks[i]!.text, voice: opts.voice, speed: opts.speed }); };
    for (let i = 0; i < Math.min(AHEAD, chunks.length); i++) ask(i);
    let next = ctx.currentTime;
    let first = true;
    for (let i = 0; i < chunks.length; i++) {
      let samples: Float32Array;
      try {
        samples = await pending[i]!;
      } catch (err) {
        if (cancelled) return;
        // Whatever is already queued plays out; the rest falls to the caller.
        const wait = Math.max(0, next - ctx.currentTime);
        setTimeout(() => { if (!cancelled) stop({ kind: 'failed', from: chunks[i]!.start, error: err instanceof Error ? err.message : String(err) }); }, wait * 1000);
        return;
      }
      if (cancelled) return;
      ask(i + AHEAD);
      if (samples.length === 0) continue;
      const buffer = ctx.createBuffer(1, samples.length, NEURAL_SAMPLE_RATE);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      // A few milliseconds of slack, so the first piece is never clipped at its start.
      const start = Math.max(next, ctx.currentTime + 0.02);
      src.start(start);
      sources.push(src);
      playing.push({ chunk: chunks[i]!, from: start, to: start + buffer.duration });
      next = start + buffer.duration;
      if (first) {
        first = false;
        opts.onFirstAudio?.(Math.round(performance.now() - asked));
        timer = setInterval(reveal, 80);
      }
    }
    // All queued: done when the last piece has played.
    const left = Math.max(0, next - ctx.currentTime);
    setTimeout(() => {
      if (cancelled) return;
      opts.onReveal?.(text.length);
      stop({ kind: 'done' });
    }, left * 1000 + 30);
  })();

  return self;
}
