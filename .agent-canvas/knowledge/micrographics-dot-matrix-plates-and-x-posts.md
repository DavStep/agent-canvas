---
title: "State marks are dot-matrix plates; X posts are readable through the fxtwitter API"
tags: [ui, motion, research]
author: agent
source: brief:kfed2a2d7
---

The owner likes a data-sheet micrographics style (the PILA branding post): dots as the atom, small mono capitals for facts, one live colour, LED-like switching instead of fades. It is adopted in `docs/motion.md` ("Micrographics"). Reuse `web/src/micro/MatrixGlyph.tsx` (3 × 3 state plates, the owner's pick from `mockups/status-dots-variants.html`: needs you and done are the full plate in amber or green, working a dot circling the ring; `ProviderGlyph` keeps a finer 5 × 5 plate) and `Roll.tsx` (rolling counts) before inventing new state marks. Plates sit on the Sessions list (its headings and the rows under Needs you, Done and Interrupted) and the top bar's working count, all at 15 px. Plates on cards and zone headers, a session "papers" spec sheet and a "This week" dot heatmap are proposed in `mockups/micrographics.html`.

x.com answers 403 to a logged-out browser. `https://api.fxtwitter.com/<user>/status/<id>` returns a post's text and direct video URLs, and `https://api.fxtwitter.com/2/profile/<user>/statuses` lists recent posts (retry once if it comes back empty). Never use the owner's own browsers or sign-ins for this.
