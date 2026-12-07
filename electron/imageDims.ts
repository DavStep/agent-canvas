// An image's natural size from its header bytes (PNG, GIF, WebP, JPEG), without decoding it in the
// main process. Anything else, or a header that does not say, is null; the editor then learns the
// size when the image loads.

export function imageDims(b: Uint8Array): { w: number; h: number } | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  const ok = (w: number, h: number) => w > 0 && h > 0 && w <= 100_000 && h <= 100_000 ? { w, h } : null;
  try {
    if (b[0] === 0x89 && ascii(1, 'PNG') && ascii(12, 'IHDR')) return ok(view.getUint32(16), view.getUint32(20));
    if (ascii(0, 'GIF8')) return ok(view.getUint16(6, true), view.getUint16(8, true));
    if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
      if (ascii(12, 'VP8X')) return ok(1 + (b[24]! | b[25]! << 8 | b[26]! << 16), 1 + (b[27]! | b[28]! << 8 | b[29]! << 16));
      if (ascii(12, 'VP8L')) { const v = view.getUint32(21, true); return ok((v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1); }
      if (ascii(12, 'VP8 ')) return ok(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
      return null;
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1]!;
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
        const len = view.getUint16(i + 2);
        // Start-of-frame markers, not the huffman (c4), arithmetic (cc) or extension (c8) tables.
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return ok(view.getUint16(i + 7), view.getUint16(i + 5));
        i += 2 + len;
      }
    }
  } catch { /* a short or odd header */ }
  return null;
}
