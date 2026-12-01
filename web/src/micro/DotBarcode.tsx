// An identity strip of dots and dashes, drawn from an id: the same id always gives the same strip
// (across restarts and in the mockups, which use this exact algorithm), and different ids give
// different ones. Neutral ink (currentColor). Its marks switch on once, left to right, as it
// arrives (motion.css). See docs/motion.md, "Micrographics".
import { memo, type CSSProperties } from 'react';

export type BarcodeMark = { row: number; x: number; w: number };

/** FNV-1a, 32 bit, over the id's UTF-16 code units. */
function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** Width in units of the mark each draw of rng() % 8 makes; 0 is no mark, only a 1-unit gap. */
const MARK_WIDTH = [1, 1, 1, 2, 2, 3, 5, 0] as const;

/**
 * The strip's marks, in units: per row, from x = 0 until the units used reach `length`, draw
 * r = rng() % 8: 0–2 a dot (1 unit), 3–4 a dash of 2, 5 a dash of 3, 6 a dash of 5, 7 no mark and
 * an extra 1-unit gap. Every mark is followed by a 1-unit gap. Rows continue the same rng. A mark
 * that would run past `length` is cut to end there, so the strip never overruns its box.
 */
export function barcodeMarks(id: string, length = 32, rows = 1): BarcodeMark[] {
  let x = fnv1a(id) || 1;
  const rng = () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    return x;
  };
  const marks: BarcodeMark[] = [];
  for (let row = 0; row < rows; row++) {
    let used = 0;
    while (used < length) {
      const w = MARK_WIDTH[rng() % 8] ?? 0;
      if (w === 0) { used += 1; continue; }
      marks.push({ row, x: used, w: Math.min(w, length - used) });
      used += w + 1;
    }
  }
  return marks;
}

export type DotBarcodeProps = {
  id: string;
  /** The strip's length in units. */
  length?: number;
  rows?: 1 | 2;
  /** One unit in px: a dot's diameter and a mark's height. */
  unit?: number;
  /** Given, the strip is an image with this name; else it is decoration (aria-hidden). */
  label?: string;
  className?: string;
};

export const DotBarcode = memo(function DotBarcode({ id, length = 32, rows = 1, unit = 4, label, className }: DotBarcodeProps) {
  const marks = barcodeMarks(id, length, rows);
  // Rows are one unit tall with a one-unit gap between them.
  const height = (rows * 2 - 1) * unit;
  return (
    <svg className={className ? `dbar ${className}` : 'dbar'} width={length * unit} height={height} viewBox={`0 0 ${length * unit} ${height}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {marks.map(m => (
        <rect key={`${m.row}-${m.x}`} x={m.x * unit} y={m.row * 2 * unit} width={m.w * unit} height={unit} rx={unit / 2}
          style={{ '--x': m.x } as CSSProperties} />
      ))}
    </svg>
  );
});
