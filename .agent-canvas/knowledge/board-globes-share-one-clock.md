---
title: "Globes on the board turn from one shared clock and loop, never one per card"
tags: [canvas, globe, performance]
author: agent
source: brief:k9c0233ba
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

A project orchestrator's globe on the board is `BoardGlobe` (`web/src/agent/BoardGlobe.tsx`), drawn by the field in `web/src/agent/boardGlobes.ts`. Do not mount `IdleGlobe` or `mountIdleGlobe` on a card to make it turn: that starts a frame loop and redraws the planet for every card. The field draws the planet once a frame for each size in view and copies it to every globe in view, from one clock, so all globes show the same turn and the cost does not grow with their number. It schedules nothing while no turning globe is in view, the window is hidden or without focus, the reader is stale or motion is reduced. React is never told: the component has no state and no props, and a test counts commits to keep it so.

The board's zoom reaches the field through `boardScale(k)` in `Canvas.tsx`'s view watcher, called on every view move. A globe outside `.board` is treated as unscaled. If another scaled surface ever carries these globes, give the field that surface's scale too, or their picture will be cut for the wrong size.

Gotcha: the cross-fade between two pictures happens inside the one canvas (the old picture drawn at 1 - t, the new one added with `lighter` at t). Two plain `source-over` draws dip to 75% opacity half way.
