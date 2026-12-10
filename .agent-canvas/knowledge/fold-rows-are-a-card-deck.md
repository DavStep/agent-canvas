---
title: "Folded cards in a zone show as a deck, not a text row"
tags: [ui, canvas, zones, fold]
author: agent
source: none
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

The owner rejected the bare "N older" / "N finished tasks" text rows as floating text and picked a card deck from four built options (pill, deck, creature strip, peek rows). `FoldDeck` draws a card-sized face with the count and how long the folded sessions have sat, with the folded cards' edges stacked under it as offset box-shadows. Zones and cards are both smoked glass, so the face and edges are a translucent foreground tint; an opaque `--panel` fill disappears against the zone. A single finished task shows as its chip rather than folding.
