---
title: "Cards, zones and overlays use stroke-free surfaces"
tags: [ui, theme, glass]
author: agent
source: none
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The owner approved removing the outer strokes from board cards and zones. Use surface fills and shadows for grouping, including on hover. Selection, keyboard focus, search, drop targets and accessibility contrast retain visible cues. The same goes for what floats over the board: side panels (the chat dock, the canvas agent's panel, the explorer and its file, docked previews, the activity log), menus and popovers. Their border uses `--overlay-edge` (`theme.css`), which is transparent. It turns visible under Reduce Transparency (`--shell-edge`), Increase Contrast (`currentColor`) and forced colors (`CanvasText`). Use `--lift-shadow-outer` on them, not `--lift-shadow`, whose inset top highlight reads as a partial line. A new floating surface takes `border: 1px solid var(--overlay-edge)`; `sidePanel.browser.test.ts` lists the covered classes. Settings cards and Run output still share the quieter `--pane-stroke` artwork. Holographic notes use `--glass-rim`.
