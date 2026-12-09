---
title: "A state plate placed on the board also needs the off-screen pause"
tags: [motion, performance, ui]
author: agent
source: brief:ka832d32a
---

The Quiet rule in `web/src/motion.css` stops looping `.mx` plates (working, needs you, a look core) only under `.app.is-stale` and `.board-sessions[inert]`. That was enough while plates lived in the Sessions list and the top bar. Infrastructure chips (`InfraChip.tsx`) put plates on board cards, and an off-screen zone is not covered: `.zone[data-offscreen]` pauses the creature and the plan glyph's core, not `.mx`. When a plate goes anywhere on the canvas, add that place to the pause selector, as the plan glyph has.
