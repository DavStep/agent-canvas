---
title: "Keep zone filtering out of removal animations"
tags: [canvas, performance, motion]
author: agent
source: brief:kc46ea41c
---

Trace both directions of a zone-scope change with a populated board. Reading each retiring zone’s rectangle during React cleanup forces layout repeatedly as siblings unmount. Fade the already-painted, inert zones together and skip deletion ghosts when that fade finishes. On return, preserve the overview geometry and measure visible zones first. Test a reversal during the return glide so a partial camera transform cannot replace the saved overview.
