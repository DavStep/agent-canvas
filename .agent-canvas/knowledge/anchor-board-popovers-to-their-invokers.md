---
title: "Anchor board popovers to their invokers"
tags: [board, performance, project-run]
author: agent
source: brief:843f08c8-2fe6-42f8-b177-f40575fc6b49
---

Permanent CSS anchor names on controls inside the moving board can make Chromium lay out stationary window chrome on each pan frame, even while the menus are closed. Register an explicit anchor when the popover opens and remove it after its exit. Test its placement from pointer and keyboard activation, including a transformed invoker and a flipped menu at the window edge. When checking stutter, trace layout invalidations during motion and the style pass at drag start. A matching final camera rectangle can coexist with hundreds of milliseconds of input backlog.
