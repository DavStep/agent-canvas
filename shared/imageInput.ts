// Check headers before allocating a decoded bitmap. The composer also asks
// Chromium to decode the image. Dimensions alone don't prove it is intact.
export const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
export const MAX_MESSAGE_IMAGE_BYTES = 30 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 36_000_000;
export const MAX_MESSAGE_PIXELS = 60_000_000;
export const HEADER_BYTES = 192 * 1024;

export function imageSize(bytes: Uint8Array, mime: string) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number, n: number) => String.fromCharCode(...bytes.subarray(i, i + n));
  function size(width: number, height: number) {
    if (!width || !height) throw new Error('Invalid image dimensions. Export it again.');
    if (width * height > MAX_IMAGE_PIXELS || Math.max(width, height) > 16384)
      throw new Error('Crop the image to 36 megapixels or less and at most 16,384 pixels per side.');
    return { width, height };
  }
  if (mime === 'image/png' && bytes.length >= 24 && tag(0, 8) === '\x89PNG\r\n\x1a\n' && v.getUint32(8) === 13 && tag(12, 4) === 'IHDR')
    return size(v.getUint32(16), v.getUint32(20));
  if (mime === 'image/gif' && bytes.length >= 10 && /^GIF8[79]a$/.test(tag(0, 6)))
    return size(v.getUint16(6, true), v.getUint16(8, true));
  if (mime === 'image/webp' && bytes.length >= 30 && tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') {
    switch (tag(12, 4)) {
      case 'VP8X': return size(1 + (v.getUint32(23, true) >>> 8), 1 + (v.getUint32(26, true) >>> 8));
      case 'VP8L': {
        const bits = v.getUint32(21, true);
        return size((bits & 16383) + 1, ((bits >>> 14) & 16383) + 1);
      }
      case 'VP8 ': return size(v.getUint16(26, true) & 16383, v.getUint16(28, true) & 16383);
    }
  }
  if (mime === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216) {
    for (let at = 2; bytes[at] === 255 && at + 9 <= bytes.length;) {
      const marker = bytes[at + 1]!;
      if (marker === 255) { at++; continue; }
      if (marker === 218 || marker === 217) break;
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker))
        return size(v.getUint16(at + 7), v.getUint16(at + 5));
      at += 2 + v.getUint16(at + 2);
    }
  }
  throw new Error('Unreadable or mismatched image. Export it again as PNG or JPEG.');
}

export function imageBudget(bytes: number, pixels: number) {
  if (bytes > MAX_MESSAGE_IMAGE_BYTES || pixels > MAX_MESSAGE_PIXELS)
    throw new Error('Send images separately. One message can hold up to 30 MiB and 60 megapixels.');
}

export function imageBytes(data: string) {
  return data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}
