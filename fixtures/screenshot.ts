// Uncompressed RGB scanlines make the 5 MiB boundary predictable. Two flat
// panels and high-contrast rules let the browser check decoded content.
import { crc32, deflateSync } from 'node:zlib';

function chunk(tag: string, payload: Buffer) {
  const out = Buffer.alloc(payload.length + 12);
  out.writeUInt32BE(payload.length);
  out.write(tag, 4);
  payload.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

export function screenshot(width = 3000, height = 1800, noise = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height);
  let seed = 17;
  for (let y = 0; y < height; y++) {
    const start = y * stride + 1;
    const middle = start + Math.floor(width / 2) * 3;
    pixels.fill(Buffer.from([32, 64, 192]), start, middle);
    if (noise && y >= 100) {
      for (let i = start; i < start + stride - 1; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels[i] = seed >>> 24;
      }
      continue;
    }
    pixels.fill(y % 32 === 0 ? 0 : 240, middle, start + stride - 1);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

export function screenshotRef(width?: number, height?: number, noise?: boolean) {
  return { mime: 'image/png', dataUrl: 'data:image/png;base64,' + screenshot(width, height, noise).toString('base64') };
}
