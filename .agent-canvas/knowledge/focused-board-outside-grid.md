---
title: "Keep items outside a focused board’s sort area in place"
tags: [canvas, layout, drag, tidy]
author: agent
source: none
created: 2026-12-14
updated: 2026-12-15
pinned: false
---

The owner wants every board item, including running app previews, movable beyond the grid while a project is open. Snapshot the grid at pickup. A drop with its top-left corner outside stores a signed position relative to the same project. Keep those items out of packing, Tidy and automatic folds. Fit includes them, and the overview projects them back into the project without overwriting the focused positions. Dragging back inside rejoins the layout.

Only the top-left corner determines membership. A parked card can still cover the first row by almost its entire height, or a growing row can reach a parked preview. In zoneGeometry reserve their visible rectangles as obstacles before placing grid content, including section headings. Keep the saved anchors fixed and measure grid size from grid items alone. Check collisions after the glide settles and again after resize, reopen and Tidy.
