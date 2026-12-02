---
title: "Glass edges stay quiet: tune --pane-stroke, keep the contrast copy"
tags: [ui, theme, glass]
author: agent
source: none
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The owner wants the 1px edge on the glass surfaces (session cards, zones, the chat dock and every side panel, Settings cards, Run output) a touch darker than the original rim, but still visible. That edge is one SVG border-image, `--pane-stroke` (`web/src/components/glass-rim.svg`); the holographic notes' rim is `--glass-rim`. Tune those two tokens, never copy the rim into a component. Increase Contrast swaps in the brighter `glass-rim-contrast.svg` and the original `--glass-rim`, and forced colors draw solid system edges. `web/src/surfaceStroke.test.ts` holds the darker edge at 60–100 % of the contrast copy's opacity and keeps both SVGs the same shape. Below about 70 % the card's side edge merges with its own fill, so the edge reads as removed.
