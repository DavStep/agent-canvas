---
title: "Micrographics primitives live in web/src/micro; reuse them, and keep the barcode algorithm fixed"
tags: [ui, motion, micrographics]
author: agent
source: none
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

`web/src/micro/` holds the shared data-sheet pieces: `.mlabel`, `.kv` / `KV.tsx`, `.mtitle-*`, `.mindex` (type tokens `--type-*` in `theme.css`), `DotHeatmap`, `DotBarcode`, `HalftoneImage`, `HatchRule`, `OrbitDiagram` and `DotGlyph` (5 × 5 pictograms on `MatrixGlyph.tsx`'s exported `Plate`). They are listed under "Micrographics" → "Primitives" in `docs/motion.md`. Reuse them before drawing new dots, labels or dividers. They are neutral ink. The only colours are `--dot-now` and a tone that a caller passes for a state or an identity. Their motion is a one-shot `mx-on` arrival, and nothing loops.

`barcodeMarks` (FNV-1a seed, xorshift32, `rng() % 8` → dot, dashes of 2, 3 or 5, or a gap) is also used by mockups, so do not change it. A mark that would run past `length` is cut to end at `length`. Do not change `MatrixGlyph`'s state shapes, colours or motion: another session owns the status dots.
