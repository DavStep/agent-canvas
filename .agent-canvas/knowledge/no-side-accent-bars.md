---
title: "No left-edge or right-edge accent bars, ever"
tags: [ui, design, css, selection]
author: owner
source: seed
created: 2026-11-29
updated: 2026-11-29
pinned: true
---

The owner dislikes side stripes. Never mark selection, status or emphasis with a coloured `border-left` / `border-inline-start`, an inset box-shadow with a sideways offset, a thin `::before`/`::after` bar or an absolutely positioned stripe.

Instead: a selected row gets a filled rounded background (`var(--sel-fill)`), a hovered row a fainter one (`var(--row-hover)`), keyboard focus a `:focus-visible` outline in `var(--ring)`, and state a dot, an icon or a word. `web/src/noSideStripes.test.ts` enforces it in `npm test`.
