// Each protocol resolves the current board item or note and validates its source first.
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { imageMimeOf } from '../shared/boardItems.ts';
import { IMAGE_TYPES } from '../shared/attachments.ts';

// Board and note exports have their own thumbnail budget.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export interface ImageTools {
  /** The image re-encoded (`png` keeps transparency), resized so its longest side is at most
      `max`; null when it cannot be read. `onlyIfLarger`: null too when it is no larger than `max`. */
  encode(file: string, max: number, format: 'png' | 'jpg', onlyIfLarger: boolean): Buffer | null;
}

export const missing = () => new Response(null, { status: 404 });

export async function serveImage(request: Request, url: URL, file: string, immutable: boolean,
  thumbOf: (file: string) => Promise<{ file: string; mime: string } | null>,
  fetchFile: (url: string, init: RequestInit) => Promise<Response>) {
  const mime = imageMimeOf(file);
  try {
    if (!mime || !(await fs.stat(file)).isFile()) return missing();
    const thumb = url.searchParams.get('size') === 'thumb' ? await thumbOf(file).catch(() => null) : null;
    const shown = thumb ?? { file, mime };
    const range = request.headers.get('Range');
    const res = await fetchFile(pathToFileURL(shown.file).href, { method: request.method, headers: range ? { Range: range } : {} });
    const headers = new Headers(res.headers);
    headers.set('Content-Type', shown.mime);
    headers.set('X-Content-Type-Options', 'nosniff');
    // An SVG is drawn as an image only; nothing in it may run or load.
    headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    // The address names the file's version, so a copy (never changed) and a versioned file keep.
    headers.set('Cache-Control', immutable ? 'private, max-age=31536000, immutable' : 'no-store');
    return new Response(request.method === 'HEAD' ? null : res.body, { status: res.status, headers });
  } catch {
    return missing();
  }
}

export async function chatImage(file: string, name: string, image: ImageTools) {
  const mime = imageMimeOf(file);
  let stat;
  try { stat = await fs.stat(file); } catch { throw new Error(`${name} is missing.`); }
  const base = name.replace(/\.[^.]+$/, '') || 'image';
  if (mime && IMAGE_TYPES.includes(mime) && stat.size <= MAX_IMAGE_BYTES) {
    return { name, mime, data: new Uint8Array(await fs.readFile(file)) };
  }
  // Too large, or a type a chat does not take: a resized copy goes instead.
  for (const side of [2048, 1400, 1000]) {
    const data = image.encode(file, side, 'jpg', false);
    if (data === null) break;
    if (data.byteLength <= MAX_IMAGE_BYTES) return { name: `${base}.jpg`, mime: 'image/jpeg', data: new Uint8Array(data) };
  }
  throw new Error(`${name} can’t be attached as an image.`);
}
