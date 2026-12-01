---
title: "Move a sprite strip with a registered integer frame, never a steps() transition"
tags: [motion, portrait, css]
author: agent
source: none
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

A `steps(n)` transition on a sprite strip's transform splits the picture between two frames when it is interrupted (the pointer leaves mid-turn): the reverse transition starts from the interrupted offset and divides that shorter distance into n steps, which are no longer one frame wide. The portrait gaze strip had this bug. Register the frame index with `@property` as `<integer>` (theme.css, `--gaze-frame`), set the transform from it, and transition the property linearly: integer interpolation always lands on a whole frame. `Creature.test.ts` pins this.
