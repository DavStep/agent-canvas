---
title: "Board order: pins, then state, then last opened, read row by row"
tags: [board, order, zones]
author: agent
source: session:claude:bfa51b02-877a-4291-8c7a-fa3ef6b39356
created: 2026-12-09
updated: 2026-12-11
pinned: false
---

The owner set the order of cards in a grouped zone, read left to right, top row to bottom row. Pinned chats come first. Within each group, finished or waiting chats (done, answered, blocked, question, stopped) come first, then working chats, then idle chats. Ties are broken by the last time the owner opened the chat. A pin outranks state, so a pinned idle chat opened just now still comes before an unpinned finished chat.

`conversationSections` (web/src/canvas/conversationSections.ts) holds the ranking, and `readingSlot` (web/src/board/packRect.ts) places cards in rows. Cards never go back into a gap above or before the card placed last. The first row runs right from the orchestrator, and the next row starts at the left edge right under it (the owner confirmed this on 2026-12-11, after a Dec 10 change had moved rows beside it). Beside any other tall box at the left edge (a board preview, a diagram) a new row starts at the first free x, so the space right of it fills. `ReadingRow.under` holds the orchestrator's boxes. The app records opening times with `recordOpened` in conversations.ts, which runs when a chat is shown. The board applies a new order only when it is next in view, so cards do not move behind an open chat. Zones arranged by Tidy also fill rows. Manual zones that use column slots keep their columns.
