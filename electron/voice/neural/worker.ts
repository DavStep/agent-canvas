// The local voices' helper process (an Electron utility process, started by neuralMain.ts when a
// voice is first needed and stopped after a while unused). It loads Kokoro once and answers one
// request at a time, in order: no two pieces are ever made at once, so they never overlap.
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { neuralVoice } from '../../../shared/neuralVoices.ts';
import { Kokoro, type Ort } from './kokoro.ts';

export type WorkerJob = { type: 'warm'; voice: string } | { type: 'synth'; text: string; voice: string; speed: number };
export type WorkerRequest = WorkerJob & { id: number };
export type WorkerReply = { id: number; ok: true; samples?: Float32Array; ms?: number } | { id: number; ok: false; error: string };

interface Port { on(event: 'message', cb: (e: { data: unknown }) => void): void; postMessage(m: unknown): void }
const port = (process as unknown as { parentPort?: Port }).parentPort;
const dir = process.argv[2] ?? '';

let engine: Promise<Kokoro> | null = null;
const load = (): Promise<Kokoro> => {
  if (!engine) {
    const require = createRequire(import.meta.url);
    const ort = require('onnxruntime-node') as Ort;
    // Half the cores at most, and no more than four: fast enough, and the app stays smooth.
    engine = Kokoro.load(ort, dir, Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))));
    engine.catch(() => { engine = null; });
  }
  return engine;
};

let queue: Promise<void> = Promise.resolve();
async function handle(req: WorkerRequest): Promise<WorkerReply> {
  try {
    const k = await load();
    const voice = neuralVoice(req.voice);
    if (req.type === 'warm') { await k.warm(voice); return { id: req.id, ok: true }; }
    const t = performance.now();
    const samples = await k.synth(String(req.text).slice(0, 2000), voice, Math.min(2, Math.max(0.5, Number(req.speed) || 1)));
    return { id: req.id, ok: true, samples, ms: Math.round(performance.now() - t) };
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

port?.on('message', (e) => {
  const req = e.data as WorkerRequest;
  queue = queue.then(async () => port.postMessage(await handle(req)));
});
