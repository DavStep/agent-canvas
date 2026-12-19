import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';

// A fast-start movie can have a valid thumbnail and duration even when its media
// data ends mid-sample. Check only top-level box headers, never scan the payload.
export async function incompleteMovie(file: string): Promise<boolean> {
  if (!/\.(mp4|mov|m4v)$/i.test(file)) return false;
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(16);
    let offset = 0;
    for (let i = 0; i < 32 && offset + 8 <= size; i++) {
      const { bytesRead } = await handle.read(header, 0, 16, offset);
      if (bytesRead < 8) break;
      const short = header.readUInt32BE(0);
      if (short === 1 && bytesRead < 16) break;
      const length = short === 1 ? Number(header.readBigUInt64BE(8)) : short;
      if (length < (short === 1 ? 16 : 8)) break; // zero means through EOF
      offset += length;
      if (offset > size) return header.toString('ascii', 4, 8) === 'mdat';
    }
    return false;
  } finally { await handle.close(); }
}

// Chromium seeks with a single byte range. Give it an explicit length and
// Content-Range even when a file: fetch would omit the HTTP range headers.
export async function videoStream(request: Request, file: string, mime: string): Promise<Response> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let streaming = false;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return new Response(null, { status: 404 });
    const { size } = stat;
    const headers = new Headers({ 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' });
    const range = request.method === 'GET' && request.headers.get('Range');
    let start = 0;
    let end = size - 1;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
      start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
      if (match?.[1] && match[2]) end = Math.min(end, Number(match[2]));
      if (!Number.isSafeInteger(start) || start > end) {
        headers.set('Content-Range', `bytes */${size}`);
        return new Response(null, { status: 416, headers });
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    headers.set('Content-Length', String(end - start + 1));
    const status = range ? 206 : 200;
    if (request.method === 'HEAD' || !size) return new Response(null, { status, headers });
    // The stream owns the descriptor until EOF or cancellation, even across a rename.
    const stream = handle.createReadStream({ start, end, signal: request.signal });
    const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } });
    const response = new Response(body as ReadableStream<Uint8Array>, { status, headers });
    streaming = true;
    return response;
  } finally { if (!streaming) await handle.close(); }
}
