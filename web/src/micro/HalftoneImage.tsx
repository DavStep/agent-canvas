// A picture as a halftone: a cells × cells grid of dots in the neutral ink, each larger the darker
// its patch of the picture. The image is read once, through a small offscreen canvas, and drawn
// once as one SVG; nothing is kept but the radii (no loop, no redraw on scroll). See
// docs/motion.md, "Micrographics".
import { memo, useEffect, useState } from 'react';

/**
 * Luminance 0 (black) to 1 (white) per cell of an RGBA buffer `cells` pixels square, on white
 * paper: a transparent pixel reads as paper.
 */
export function lumaGrid(rgba: ArrayLike<number>, cells: number): number[][] {
  return Array.from({ length: cells }, (_, y) => Array.from({ length: cells }, (_, x) => {
    const p = (y * cells + x) * 4;
    // Rec. 709 weights in whole numbers, so white comes out exactly 1.
    const lum = (2126 * (rgba[p] ?? 255) + 7152 * (rgba[p + 1] ?? 255) + 722 * (rgba[p + 2] ?? 255)) / 2_550_000;
    const alpha = (rgba[p + 3] ?? 255) / 255;
    return 1 - alpha * (1 - lum);
  }));
}

/** A dot's radius per cell: maxR * sqrt(1 - lum), so its area follows the darkness. */
export function halftoneRadii(lum: readonly (readonly number[])[], maxR: number): number[][] {
  return lum.map(row => row.map(l => maxR * Math.sqrt(1 - Math.min(1, Math.max(0, Number.isFinite(l) ? l : 1)))));
}

/** The centred square of the picture, scaled down to cells × cells. Null when it cannot be read. */
function sample(img: HTMLImageElement, cells: number): number[][] | null {
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(cells, cells)
    : Object.assign(document.createElement('canvas'), { width: cells, height: cells });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, cells, cells);
  try {
    return lumaGrid(ctx.getImageData(0, 0, cells, cells).data, cells);
  } catch {
    // A picture from another origin taints the canvas; it is left blank rather than half drawn.
    return null;
  }
}

/** Smaller than this (in cells) a dot is not drawn: white paper. */
const MIN_R = 0.04;

export type HalftoneImageProps = {
  src: string;
  alt: string;
  /** Dots across and down. */
  cells?: number;
  /** The drawing's side in px. */
  size?: number;
  className?: string;
};

export const HalftoneImage = memo(function HalftoneImage({ src, alt, cells = 32, size = 128, className }: HalftoneImageProps) {
  const [radii, setRadii] = useState<number[][] | null>(null);
  useEffect(() => {
    setRadii(null);
    let alive = true;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!alive) return;
      const lum = sample(img, cells);
      setRadii(lum && halftoneRadii(lum, 0.5));
    };
    img.src = src;
    return () => { alive = false; img.onload = null; };
  }, [src, cells]);
  return (
    <svg className={className ? `htone ${className}` : 'htone'} width={size} height={size} viewBox={`0 0 ${cells} ${cells}`} role="img" aria-label={alt}>
      {radii?.flatMap((row, y) => row.flatMap((r, x) => r < MIN_R ? [] : [
        <circle key={y * cells + x} cx={x + .5} cy={y + .5} r={Math.round(r * 1000) / 1000} />,
      ]))}
    </svg>
  );
});
