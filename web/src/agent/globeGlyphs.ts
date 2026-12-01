// The letter globe and the corner’s brief Codex blink use the same seeded glyphs.
export const STRAYS = [...'#%&*+=/<>?@$~^|:;0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

export function glyphNoise(n: number, seed: number): number {
  let h = (n * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const strayGlyph = (cell: number) => STRAYS[Math.floor(glyphNoise(cell, 5) * STRAYS.length)]!;
