---
title: "The corner planet's moon is drawn on the globe's LED grid, not as a CSS ball"
tags: [globe, planet, moon, motion, style]
author: agent
source: session:899bd8a2-b8e5-4cf7-bee7-6a9b8cffb990
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

The owner disliked the selected backend's moon as a smooth CSS gradient ball: it did not match the dot-matrix planet. It is now drawn by `mountIdleGlobe` (`web/src/agent/idleGlobe.ts`, `moonAt` / `moonLevel`) on the same pixel grid as the ball, in the same grey steps and light, tinted `--backend-accent`, on the rings' canvas so it keeps full strength when the face fades. Anything new that sits on or around the planet should be drawn on that grid too, not as a separate smooth element.

`app_launch` with `build: "dev"` only starts a checkout inside the session's own folder; a worktree elsewhere in `/tmp` is refused, so move or create the worktree under the session folder to verify it.
