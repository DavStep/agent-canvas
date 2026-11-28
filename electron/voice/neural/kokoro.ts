// Kokoro-82M on ONNX Runtime: text to 24 kHz speech in one of the offered voices. Runs in the
// voices' helper process (worker.ts), never in the main process, so a long sentence never holds
// up the app. The model and the lexicons are read from the voices folder (download.ts).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { NeuralVoice } from '../../../shared/neuralVoices.ts';
import { KOKORO_VOCAB, MODEL_FILE } from './catalog.ts';
import { EnglishG2P, type Lexicon } from './g2p.ts';

/** The part of onnxruntime-node used here. */
export interface Ort {
  InferenceSession: { create(file: string, options: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: string, data: unknown, dims: number[]) => unknown;
}
interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>>;
  release?(): Promise<void>;
}

/** Kokoro reads at most 510 symbols at once (512 with the pads at either end). */
const MAX_TOKENS = 510;
const STYLE_DIM = 256;

/** Phonemes to the model's input ids, dropping any symbol it has no token for. */
export function tokenize(phonemes: string): number[] {
  const ids: number[] = [];
  for (const c of phonemes) {
    const id = KOKORO_VOCAB[c];
    if (id !== undefined) ids.push(id);
    if (ids.length >= MAX_TOKENS) break;
  }
  return ids;
}

export class Kokoro {
  private g2p = new Map<'gb' | 'us', Promise<EnglishG2P>>();
  private styles = new Map<string, Promise<Float32Array>>();

  private constructor(private ort: Ort, private session: OrtSession, private dir: string) {}

  static async load(ort: Ort, dir: string, threads: number): Promise<Kokoro> {
    const session = await ort.InferenceSession.create(path.join(dir, MODEL_FILE.name), {
      executionProviders: ['cpu'], intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all',
    });
    return new Kokoro(ort, session, dir);
  }

  private lexicon(accent: 'gb' | 'us'): Promise<EnglishG2P> {
    let g = this.g2p.get(accent);
    if (!g) {
      const read = async (name: string) => JSON.parse(await readFile(path.join(this.dir, `${accent}_${name}.json`), 'utf8')) as Lexicon;
      g = Promise.all([read('gold'), read('silver')]).then(([gold, silver]) => new EnglishG2P({ british: accent === 'gb', gold, silver }));
      this.g2p.set(accent, g);
    }
    return g;
  }

  private style(voice: NeuralVoice): Promise<Float32Array> {
    let s = this.styles.get(voice.kokoro);
    if (!s) {
      s = readFile(path.join(this.dir, `${voice.kokoro}.bin`)).then((b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
      this.styles.set(voice.kokoro, s);
    }
    return s;
  }

  /** Readies a voice's lexicon and style, so its first sentence comes as fast as the rest. */
  async warm(voice: NeuralVoice): Promise<void> {
    await Promise.all([this.lexicon(voice.british ? 'gb' : 'us'), this.style(voice)]);
  }

  async phonemes(text: string, voice: NeuralVoice): Promise<string> {
    return (await this.lexicon(voice.british ? 'gb' : 'us')).phonemize(text);
  }

  /** One piece of a reply (shared/neuralVoices.ts speechChunks), spoken: mono 24 kHz samples. */
  async synth(text: string, voice: NeuralVoice, speed: number): Promise<Float32Array> {
    const ids = tokenize(await this.phonemes(text, voice));
    if (ids.length === 0) return new Float32Array(0);
    const style = await this.style(voice);
    // The style vector depends on the input's length (Kokoro's voices hold one per length).
    const row = Math.min(ids.length, style.length / STYLE_DIM - 1);
    const input = BigInt64Array.from([0, ...ids, 0].map((n) => BigInt(n)));
    const out = await this.session.run({
      input_ids: new this.ort.Tensor('int64', input, [1, input.length]),
      style: new this.ort.Tensor('float32', style.slice(row * STYLE_DIM, (row + 1) * STYLE_DIM), [1, STYLE_DIM]),
      speed: new this.ort.Tensor('float32', Float32Array.from([speed]), [1]),
    });
    const wave = out.waveform?.data;
    if (!(wave instanceof Float32Array)) throw new Error('The voice model gave no audio.');
    return wave;
  }

  async release(): Promise<void> {
    await this.session.release?.();
  }
}
