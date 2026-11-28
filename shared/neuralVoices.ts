// The local neural voices: Kokoro-82M (Apache-2.0) running on this Mac (electron/voice/neural/),
// what Settings → Voice offers of it, and how a reply is cut into pieces to speak. Shared by the
// page and the main process; no Node imports here. docs/voices.md says how the voices were
// chosen and where each file comes from.

/** The four voices offered, by their names in Settings. */
export type NeuralVoiceId = 'butler' | 'warm' | 'clear' | 'natural';

export interface NeuralVoice {
  id: NeuralVoiceId;
  /** Its name in Settings. */
  name: string;
  /** One line about it in Settings. */
  description: string;
  /** Kokoro's own voice name (a style file in the download). */
  kokoro: string;
  /** Read with the British lexicon (misaki gb) or the American one (us). */
  british: boolean;
}

export const NEURAL_VOICES: readonly NeuralVoice[] = [
  { id: 'butler', name: 'Butler', description: 'A calm, unhurried English gentleman. The default.', kokoro: 'bm_george', british: true },
  { id: 'warm', name: 'Warm', description: 'A warm, easy American man.', kokoro: 'am_michael', british: false },
  { id: 'clear', name: 'Clear', description: 'A clear, composed English woman.', kokoro: 'bf_emma', british: true },
  { id: 'natural', name: 'Natural', description: 'A natural, friendly American woman: the most expressive.', kokoro: 'af_heart', british: false },
];

export const DEFAULT_NEURAL_VOICE: NeuralVoiceId = 'butler';
export const neuralVoice = (id: string): NeuralVoice => NEURAL_VOICES.find((v) => v.id === id) ?? NEURAL_VOICES[0]!;

/** Kokoro speaks at 24 kHz, one channel. */
export const NEURAL_SAMPLE_RATE = 24_000;
/** Kokoro's own speed control, as Settings offers it. */
export const SPEED_MIN = 0.8;
export const SPEED_MAX = 1.3;

/** absent: not downloaded. downloading: under way (received of total bytes). ready: on disk and
    checked. error: the last download or load failed (`error` says why). unavailable: this build
    cannot run the voices (not macOS on Apple silicon, or the runtime is missing). */
export type NeuralState = 'absent' | 'downloading' | 'ready' | 'error' | 'unavailable';

export interface NeuralStatus {
  state: NeuralState;
  received: number;
  total: number;
  error?: string;
  /** The model is loaded in its helper process now (released after a while unused). */
  loaded?: boolean;
}

export interface NeuralSpeakRequest { text: string; voice: NeuralVoiceId; speed: number }

/** A piece of a reply to synthesize at once: [start, end) in the text. */
export interface SpeechChunk { text: string; start: number; end: number }

/** Kokoro sounds thin on very short inputs (its VOICES.md: under 10 to 20 tokens), so the first
    piece runs to at least this many characters; it is kept short otherwise, so speech starts fast. */
const FIRST_MIN = 24;
/** Later pieces gather whole sentences to about this length (each is made while the one before
    plays), and never pass the hard limit (Kokoro takes 510 tokens, and rushes long ones). */
const LATER_TARGET = 140;
const HARD_MAX = 320;

/** Cuts a reply into pieces: a short first one, so the voice starts quickly, then sentence-sized
    ones. Each is spoken with the same voice; the cuts fall at sentence and clause ends. */
export function speechChunks(text: string): SpeechChunk[] {
  // Clauses with their punctuation and the spaces after; `end` marks a sentence end.
  const units: { start: number; end: number; sentenceEnd: boolean }[] = [];
  const re = /[^.!?…;:,—]+(?:[.!?…]+["”')\]]*|[;:,—])?\s*/g;
  for (const m of text.matchAll(re)) {
    if (!m[0]) continue;
    const start = m.index!;
    const end = start + m[0].length;
    const body = m[0].trimEnd();
    units.push({ start, end, sentenceEnd: /[.!?…]["”')\]]*$/.test(body) || end >= text.length });
  }
  // Long clauses are cut at word boundaries.
  const pieces: typeof units = [];
  for (const u of units) {
    let s = u.start;
    while (u.end - s > HARD_MAX) {
      const cut = text.lastIndexOf(' ', s + HARD_MAX);
      const at = cut > s + 40 ? cut + 1 : s + HARD_MAX;
      pieces.push({ start: s, end: at, sentenceEnd: false });
      s = at;
    }
    pieces.push({ start: s, end: u.end, sentenceEnd: u.sentenceEnd });
  }
  const chunks: SpeechChunk[] = [];
  let at = 0;
  while (at < pieces.length) {
    const first = chunks.length === 0;
    const start = pieces[at]!.start;
    let end = pieces[at]!.end;
    let i = at + 1;
    const len = () => text.slice(start, end).trim().length;
    if (first) {
      while (i < pieces.length && len() < FIRST_MIN) end = pieces[i++]!.end;
    } else {
      while (i < pieces.length) {
        const ended = pieces[i - 1]!.sentenceEnd;
        if (ended && len() >= LATER_TARGET) break;
        if (pieces[i]!.end - start > HARD_MAX) break;
        end = pieces[i++]!.end;
      }
    }
    const body = text.slice(start, end);
    const lead = body.length - body.trimStart().length;
    const trimmed = body.trim();
    if (trimmed) chunks.push({ text: trimmed, start: start + lead, end: start + lead + trimmed.length });
    at = i;
  }
  return chunks;
}
