---
title: "Board cards read like text, in one priority order"
tags: [board, zones, ordering, tidy, cards]
author: agent
source: session:f2f3c2e0-6e4a-44a4-9d23-39f04a2c559b
created: 2026-12-11
updated: 2026-12-11
pinned: false
---

The owner wants a zone read like text: the top-left card is the top priority, then along the row, then the next row. The order is pinned, blocked, questions, answered, done, working, idle, then the chat the owner last opened or wrote to. Every place that orders cards shares one comparator, `sortCards` and `boardTier` in `web/src/order.ts`: grouped zones (`conversationSections.ts`), Tidy in manual zones (`tidyZone`) and the app's session list. The tiers follow the word the card shows (`replyReason` in `shared/attention.ts`), so a finished turn that says Blocked ranks with blocked requests and one that asks or only planned ranks with questions. A card stopped by the owner counts as done. The owner did not place working chats or "To look at" turns. Working chats sit between done and idle, and "To look at" turns count as done.

A card's `C / NN` number is its position on the board (sorted by top, then left), never a separate rank. Before this change, manual zones numbered cards by live recency, so the numbers seemed random. Grouped zones still move a chat only when its pin or tier changes. Within a tier, Refresh sorts again by last interaction.

Gotcha: the orchestrator and linked boards are not in a zone's saved slots, but the zone draws them in column 0. Reading the slots row by row with them there pushes column 0 down a row, which put the zone's top card in the second row. `readSlots` in `web/src/canvas/stackCards.ts` reads them first and the slots separately.
