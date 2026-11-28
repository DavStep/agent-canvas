// The main process's side of the local voices: whether they are downloaded, the download itself
// (with progress pushed to the page), removing them, and the helper process that speaks
// (worker.ts): started on first use, so nothing loads until a voice is wanted, and stopped after
// IDLE_MS unused, so the model's memory is given back.
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import type { NeuralSpeakRequest, NeuralStatus } from '../../../shared/neuralVoices.ts';
import { NEURAL_VOICES } from '../../../shared/neuralVoices.ts';
import { VOICE_FILES, type VoiceFile } from './catalog.ts';
import { bytesOnDisk, downloadAll, isInPlace, type Fetch } from './download.ts';
import type { WorkerJob, WorkerReply } from './worker.ts';

/** How long the model stays loaded after the last word. */
export const IDLE_MS = 3 * 60_000;
const PROGRESS_EVERY_MS = 200;

/** The helper process as neuralMain needs it (Electron's UtilityProcess). */
export interface Helper {
  postMessage(m: unknown): void;
  on(event: 'message', cb: (m: unknown) => void): void;
  on(event: 'exit', cb: (code: number) => void): void;
  kill(): boolean;
}

export interface NeuralDeps {
  /** The voices folder (~/Library/Application Support/Agent canvas/voices). */
  dir: string;
  /** Starts the helper; null when this build cannot (not Apple silicon, or no runtime). */
  spawn: ((dir: string) => Helper) | null;
  push(status: NeuralStatus): void;
  /** The demo and the e2e runs download nothing. */
  canDownload: boolean;
  fetch?: Fetch;
  /** The files to fetch (catalog.ts; tests pass small ones). */
  files?: readonly VoiceFile[];
}

export function createNeural(deps: NeuralDeps) {
  const files = deps.files ?? VOICE_FILES;
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  let downloading: { received: number; promise: Promise<NeuralStatus>; abort: AbortController } | null = null;
  let lastError: string | undefined;
  let helper: Helper | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let nextId = 1;
  const waits = new Map<number, (r: WorkerReply) => void>();

  async function ready(): Promise<boolean> {
    for (const f of files) if (!(await isInPlace(deps.dir, f))) return false;
    return true;
  }

  async function status(): Promise<NeuralStatus> {
    const total = totalBytes;
    if (deps.spawn === null) return { state: 'unavailable', received: 0, total, error: 'The local voices need a Mac with Apple silicon.' };
    if (downloading) return { state: 'downloading', received: downloading.received, total };
    if (await ready()) return { state: 'ready', received: total, total, loaded: helper !== null };
    const received = await bytesOnDisk(deps.dir, files);
    return lastError ? { state: 'error', received, total, error: lastError } : { state: 'absent', received, total };
  }

  function download(): Promise<NeuralStatus> {
    if (downloading) return downloading.promise;
    if (!deps.canDownload) return Promise.resolve({ state: 'absent', received: 0, total: totalBytes, error: 'The demo does not download voices.' });
    if (deps.spawn === null) return status();
    const abort = new AbortController();
    let pushed = 0;
    const d = { received: 0, abort, promise: null as unknown as Promise<NeuralStatus> };
    downloading = d;
    lastError = undefined;
    d.promise = (async () => {
      try {
        await downloadAll(deps.dir, files, {
          fetch: deps.fetch,
          signal: abort.signal,
          onProgress: (received) => {
            d.received = received;
            const now = Date.now();
            if (now - pushed >= PROGRESS_EVERY_MS) {
              pushed = now;
              deps.push({ state: 'downloading', received, total: totalBytes });
            }
          },
        });
      } catch (err) {
        lastError = abort.signal.aborted ? undefined : err instanceof Error ? err.message : String(err);
      } finally {
        downloading = null;
      }
      const s = await status();
      deps.push(s);
      return s;
    })();
    deps.push({ state: 'downloading', received: 0, total: totalBytes });
    return d.promise;
  }

  function stopHelper(): void {
    if (idle) { clearTimeout(idle); idle = null; }
    const h = helper;
    helper = null;
    for (const done of [...waits.values()]) done({ id: 0, ok: false, error: 'The voice stopped.' });
    waits.clear();
    h?.kill();
  }

  async function remove(): Promise<NeuralStatus> {
    downloading?.abort.abort();
    await downloading?.promise.catch(() => {});
    stopHelper();
    lastError = undefined;
    await rm(deps.dir, { recursive: true, force: true });
    const s = await status();
    deps.push(s);
    return s;
  }

  function startHelper(): Helper {
    if (helper) return helper;
    if (!deps.spawn) throw new Error('The local voices need a Mac with Apple silicon.');
    const h = deps.spawn(deps.dir);
    helper = h;
    h.on('message', (m) => {
      const r = m as WorkerReply;
      const done = waits.get(r.id);
      if (done) { waits.delete(r.id); done(r); }
    });
    h.on('exit', () => {
      if (helper !== h) return;
      helper = null;
      for (const done of [...waits.values()]) done({ id: 0, ok: false, error: 'The voice helper stopped.' });
      waits.clear();
    });
    return h;
  }

  function call(req: WorkerJob): Promise<WorkerReply> {
    const h = startHelper();
    if (idle) clearTimeout(idle);
    const id = nextId++;
    return new Promise<WorkerReply>((resolve) => {
      waits.set(id, resolve);
      h.postMessage({ ...req, id });
    }).finally(() => {
      if (idle) clearTimeout(idle);
      if (waits.size === 0) idle = setTimeout(stopHelper, IDLE_MS);
    });
  }

  const voiceId = (v: unknown): string => (NEURAL_VOICES.some((x) => x.id === v) ? String(v) : NEURAL_VOICES[0]!.id);

  /** Loads the model (and a voice) ahead of speech: a call starting, or Preview pressed. */
  async function warm(voice: unknown): Promise<boolean> {
    if (!(await ready())) return false;
    const r = await call({ type: 'warm', voice: voiceId(voice) });
    return r.ok;
  }

  /** One piece of a reply, as samples; throws when the voices are not there or fail. */
  async function speak(req: NeuralSpeakRequest): Promise<Float32Array> {
    if (!(await ready())) throw new Error('The local voices are not downloaded.');
    const text = typeof req?.text === 'string' ? req.text.slice(0, 2000) : '';
    if (!text.trim()) return new Float32Array(0);
    const r = await call({ type: 'synth', text, voice: voiceId(req.voice), speed: Number(req.speed) || 1 });
    if (!r.ok) throw new Error(r.error);
    return r.samples ?? new Float32Array(0);
  }

  return { status, download, remove, warm, speak, stop: stopHelper, exists: () => existsSync(deps.dir) };
}

export type Neural = ReturnType<typeof createNeural>;
