---
title: "A card's dot plate and its state word come from one derived state"
tags: [cards, status, micrographics, rail]
author: agent
source: session:3865acd2-143d-4bbe-b7af-5379051fda03
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The owner saw an amber plate beside a blue "Answered" and beside a red "Blocked". The plate (`matrixStateOf`) and the word (`doneLabel`/`finishedTone`) had been derived separately, with different rules for "answered", and `attentionOf` put Blocked in amber.

`web/src/cardState.ts` is now the one place a session's board state is decided. `cardStateOf(s, now)` gives the word, its tone, its icon, the plate and the card's classes. The card, the infra chip (`micro/status.ts` delegates to it), the Sessions rail (row colour and grouping) and the chat divider's icons all read it.

Rules:
- Add a new state to `CARD_STATES`. Never give a surface its own plate or word mapping.
- `web/src/cardState.test.ts` resolves the plate's colour (micro.css) and the word's (app.css) through theme.css aliases and holds them equal for every state. A new state or a recoloured token must pass it.
- Blocked wears the interruption red: the × plate, the red word and an alert mark on its reason.
- In the rail, Plan ready, Asks you and Blocked sit under Needs you, never under a green Done.
- The top bar's counts (`BoardTotal`) draw an unlit plate and a muted word at 0, and are lit only above 0.

Open point: `attentionOf` still counts Answered (blue) in "N need you".
