// How loud the owner's microphone is right now, 0 to 1: from the on-device listener's level events
// (speech mode, electron/voice/listen.swift) or a meter on the realtime call's microphone stream.
// The composer's glow (chat/ComposerGlow.tsx) follows it. A preview call, the e2e run and the
// comparison screenshots set a scripted level instead (agentCanvasVoice.micLevel(x)).

let live = 0;
let scripted: number | null = null;
const listeners = new Set<(level: number) => void>();

const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);
const tell = () => { const l = micLevel(); listeners.forEach((f) => f(l)); };

/** The level now: the scripted one while it is set, else the microphone's. */
export const micLevel = (): number => scripted ?? live;

/** The microphone's level, as heard. */
export function setMicLevel(level: number): void {
  live = clamp(level);
  if (scripted === null) tell();
}

/** A scripted level (null hands back to the microphone). */
export function scriptMicLevel(level: number | null): void {
  scripted = level === null ? null : clamp(level);
  tell();
}

export function onMicLevel(f: (level: number) => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** Meters a microphone stream about 20 times a second (realtime calls; the speech listener reports
    its own). Stop it when the stream ends. */
export function meterStream(stream: MediaStream): () => void {
  if (stream.getAudioTracks().length === 0 || typeof AudioContext === 'undefined') return () => {};
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const source = ctx.createMediaStreamSource(stream);
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += s * s;
    const db = 20 * Math.log10(Math.max(Math.sqrt(sum / samples.length), 1e-7));
    // The same scale as the listener's: -50 dB is silence, -10 dB loud speech.
    setMicLevel((db + 50) / 40);
  }, 50);
  return () => {
    clearInterval(timer);
    source.disconnect();
    void ctx.close();
    setMicLevel(0);
  };
}
