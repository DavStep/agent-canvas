// Small pictograms on the provider's 5 × 5 dot-matrix plate (MatrixGlyph.tsx's Plate), in the
// neutral ink of the text they sit in: a branch, a clock, a model, a folder and so on. Every dot of
// the grid is drawn, the unlit ones faintly, so they sit in a row of state plates as one family.
// They arrive as a provider's plate does (motion.css, `mx-on` in drawing order) and then hold.
// See docs/motion.md, "Micrographics".
import { memo } from 'react';
import { Plate } from './MatrixGlyph.tsx';

/** The provider's grid (MatrixGlyph.tsx): 5 × 5 fine dots in the same 15 px box. */
const GLYPH_GRID = { n: 5, pitch: 3, r: 1.1 } as const;

/**
 * Lit cells per pictogram, as row * 5 + column, in drawing order (the order they switch on in).
 *
 *     0  1  2  3  4
 *     5  6  7  8  9
 *    10 11 12 13 14
 *    15 16 17 18 19
 *    20 21 22 23 24
 */
export const DOT_GLYPHS = {
  // A trunk with a branch leaving it and running up beside it.
  branch: [21, 16, 11, 6, 1, 17, 13, 8, 3],
  // A round face, its hands at three o'clock.
  clock: [1, 2, 3, 9, 14, 19, 23, 22, 21, 15, 10, 5, 7, 12, 13],
  // A down arrow, for the rail’s app update.
  download: [2, 7, 12, 10, 14, 16, 18, 22],
  // A cube seen from a corner: the hexagon and the edge down its front.
  model: [2, 8, 14, 19, 23, 22, 21, 15, 10, 6, 12, 17],
  // A folder with its tab up on the left.
  folder: [0, 1, 5, 6, 7, 8, 9, 14, 19, 24, 23, 22, 21, 20, 15, 10],
  // A terminal's window with a prompt in it: ">" and the cursor.
  terminal: [0, 1, 2, 3, 4, 9, 14, 19, 24, 23, 22, 21, 20, 15, 10, 5, 6, 12, 16, 18],
  // An almond with its pupil.
  eye: [10, 6, 7, 8, 14, 18, 17, 16, 12],
  // A tick.
  check: [15, 21, 17, 13, 9],
  // A list: three bullets, each with its line.
  plan: [0, 2, 3, 4, 10, 12, 13, 14, 20, 22, 23, 24],
  // A pushpin with a cap, wide shoulder and straight needle.
  pin: [1, 2, 3, 7, 11, 12, 13, 17, 22],
  // A ring bow, its shaft to the right and one tooth.
  key: [5, 6, 7, 12, 17, 16, 15, 10, 13, 14, 19],
  // A square die with an open window, two pins above and below and one at each side.
  chip: [6, 7, 8, 13, 18, 17, 16, 11, 1, 3, 14, 23, 21, 10],
  // A round globe with its equator and a meridian.
  globe: [1, 2, 3, 9, 14, 19, 23, 22, 21, 15, 10, 5, 11, 12, 13, 7, 17],
  // A slanted link, one loop drawn as a long ring.
  link: [20, 15, 11, 7, 3, 4, 9, 13, 17, 21],
} as const satisfies Record<string, readonly number[]>;

export type DotGlyphName = keyof typeof DOT_GLYPHS;

export const DotGlyph = memo(function DotGlyph({ name }: { name: DotGlyphName }) {
  return <Plate grid={GLYPH_GRID} lit={DOT_GLYPHS[name]} variant={`dg dg-${name}`} />;
});
