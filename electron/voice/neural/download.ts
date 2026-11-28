// Fetches the local voices' files (catalog.ts) into the voices folder: each one to <name>.part,
// picked up where it stopped when the last try was cut off (an HTTP Range request), checked
// against its size and SHA-256, and only then renamed into place. The files are data: nothing
// fetched is ever run, and only the catalog's fixed URLs are fetched.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { ALLOWED_HOSTS, type VoiceFile } from './catalog.ts';

export type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal; redirect: 'follow' }) => Promise<Response>;

export interface DownloadOptions {
  fetch?: Fetch;
  signal?: AbortSignal;
  /** Bytes of this file on disk so far. */
  onBytes?: (have: number) => void;
}

const sizeOf = async (file: string): Promise<number> => {
  try { return (await stat(file)).size; } catch { return 0; }
};

const allowed = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED_HOSTS.some((h) => h.test(u.hostname));
  } catch { return false; }
};

/** Whether `file` is in place: its final name, at its size. (Its hash was checked on the way in.) */
export async function isInPlace(dir: string, file: VoiceFile): Promise<boolean> {
  return (await sizeOf(path.join(dir, file.name))) === file.size;
}

/** Downloads one file into `dir`, resuming a .part left by an earlier try. */
export async function downloadFile(dir: string, file: VoiceFile, opts: DownloadOptions = {}): Promise<void> {
  const final = path.join(dir, file.name);
  if (await isInPlace(dir, file)) { opts.onBytes?.(file.size); return; }
  if (!allowed(file.url)) throw new Error(`Refusing to fetch ${file.name} from ${file.url}`);
  await mkdir(dir, { recursive: true });
  const part = `${final}.part`;
  let have = await sizeOf(part);
  if (have > file.size) { await rm(part, { force: true }); have = 0; }

  const hash = createHash('sha256');
  if (have > 0) {
    // What came before is hashed again, so the whole file is checked, not just the new part.
    for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer);
  }
  opts.onBytes?.(have);

  if (have < file.size) {
    const fetcher: Fetch = opts.fetch ?? ((url, init) => fetch(url, init));
    const res = await fetcher(file.url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: opts.signal, redirect: 'follow' });
    if (res.url && !allowed(res.url)) throw new Error(`${file.name} was redirected somewhere unexpected.`);
    if (res.status === 200 && have > 0) {
      // The server sent the whole file: start again.
      await rm(part, { force: true });
      return downloadFresh(dir, file, res, opts);
    }
    if (res.status !== 200 && res.status !== 206) throw new Error(`Could not download ${file.name} (HTTP ${res.status}).`);
    await pipeInto(part, res, hash, have, file, opts);
  }

  const digest = hash.digest('hex');
  if (digest !== file.sha256) {
    await rm(part, { force: true });
    throw new Error(`${file.name} did not match its checksum; it was removed. Try again.`);
  }
  await rename(part, final);
}

async function downloadFresh(dir: string, file: VoiceFile, res: Response, opts: DownloadOptions): Promise<void> {
  const final = path.join(dir, file.name);
  const part = `${final}.part`;
  const hash = createHash('sha256');
  await pipeInto(part, res, hash, 0, file, opts);
  if (hash.digest('hex') !== file.sha256) {
    await rm(part, { force: true });
    throw new Error(`${file.name} did not match its checksum; it was removed. Try again.`);
  }
  await rename(part, final);
}

async function pipeInto(part: string, res: Response, hash: ReturnType<typeof createHash>, from: number, file: VoiceFile, opts: DownloadOptions): Promise<void> {
  if (!res.body) throw new Error(`No data for ${file.name}.`);
  const out = createWriteStream(part, { flags: from > 0 ? 'a' : 'w' });
  let have = from;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      have += chunk.byteLength;
      if (have > file.size) throw new Error(`${file.name} is larger than expected.`);
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', r));
      opts.onBytes?.(have);
    }
  } finally {
    await new Promise<void>((resolve) => out.end(resolve));
  }
  if (have !== file.size) throw new Error(`${file.name} stopped short; it will pick up from there next time.`);
}

/** Downloads every file in turn; `onProgress` gets the bytes in place of the total. */
export async function downloadAll(dir: string, files: readonly VoiceFile[], opts: { fetch?: Fetch; signal?: AbortSignal; onProgress?: (received: number) => void } = {}): Promise<void> {
  let done = 0;
  for (const f of files) {
    await downloadFile(dir, f, { fetch: opts.fetch, signal: opts.signal, onBytes: (have) => opts.onProgress?.(done + have) });
    done += f.size;
  }
}

/** Bytes of the catalog already on disk (whole files and parts), for the progress shown first. */
export async function bytesOnDisk(dir: string, files: readonly VoiceFile[]): Promise<number> {
  let n = 0;
  for (const f of files) {
    const whole = await sizeOf(path.join(dir, f.name));
    n += whole === f.size ? whole : Math.min(await sizeOf(path.join(dir, `${f.name}.part`)), f.size);
  }
  return n;
}
