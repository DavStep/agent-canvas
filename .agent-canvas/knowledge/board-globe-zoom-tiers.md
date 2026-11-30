---
title: "A board globe's picture follows its size on the screen: three tiers, squares that do not scale"
tags: [canvas, globe, zoom]
author: agent
source: brief:k9c0233ba
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

The picture is chosen from the globe's diameter on the screen in CSS pixels (its box times the board's zoom; nothing on the board is scaled back against the zoom). From 36px it is `detail`, the crisp planet turning at 12 frames a second. From 22px to 36px it is `simple`, the same ball without its air, still. Under 22px it is `dot`, a smooth lit disc. For the 58px orchestrator globe the edges are at about 62% and 38% zoom. A tier is kept 2px past its edge either way, so a zoom resting on an edge does not flip between two pictures.

Why these edges: the squares keep the size they have at 100% (about 1.5 CSS px), so the size is the count of squares across. Under about 24 across a coast is one or two squares and a turn reads as flicker. Under about 15 the squares no longer make a circle.

Keep the pitch constant when cutting a picture for another zoom (`boardGrid`). The idle globe's `globeCells` floors the pitch per size, which at arbitrary zooms flips between 2 and 3 device pixels and makes neighbouring zoom levels visibly brighter or dimmer. A canvas scaled down by the board's transform shimmers, and one left at a fraction of a device pixel blurs its squares into their gaps, so the picture is cut again and placed on whole device pixels once the view has rested for 140 ms. During the gesture it is only scaled, and cut again early only when it is 1.5 times off its size.

Request globes near the corner rings stay still on purpose: at 22px they are at the size where a board globe stops turning.
