---
title: "Status plates are one 15 px size and each state has its own stepped motion; only working and needs-you loop"
tags: [ui, motion]
author: agent
source: session:04e38ef9-4739-495e-a28f-a51c3654f8ef
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

"The dots look smaller in the chat" had two causes: 5 × 5 plates squeezed tiny dots into 15 px, and the top bar's working count drew its plate at 13 px. The owner's fix is the 3 × 3 plate of large dots (`web/src/micro/MatrixGlyph.tsx`); keep every state plate at its own 15 px (no size overrides per place), and the chat's single `.dot` at 7 px everywhere, tool rows included. Don't go back to a finer grid for states to fit more glyphs: needs you, answered, done and to look at all share the full plate and differ by colour, by motion and by the word beside them.

Motion (`web/src/motion.css`): dots switch with `steps(1, end)`, never fade. Working walks its ring and needs you pulses once every `--t-call`; those are the only loops, and the Quiet rules hold them when the reader is stale or the Sessions drawer is closed. Answered blinks once, done fills by diagonal (`--d`), to look at winks its centre (`.core`) twice, interrupted flickers once, idle never moves; then they hold a still frame so idle CPU stays flat. A row under Needs you, Done or Interrupted in the Sessions list shows its own plate (`web/src/micro/status.ts`). To capture these for evidence, re-create the nodes, pause `document.getAnimations()` and seek `currentTime`: finished one-shot animations drop out of `getAnimations()`, so seeking after load misses them.
