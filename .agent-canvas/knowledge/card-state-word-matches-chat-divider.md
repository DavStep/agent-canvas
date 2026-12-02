---
title: "A card's state word is the word its chat's closing divider says"
tags: [board, chat, status]
author: agent
source: session:33129c6e-4315-4aa8-981b-65ba94b6350b
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The owner wants a session card and its chat to name a finished turn with the same word. Do not swap in card-only synonyms such as "New reply" for Done. The card's word comes from `web/src/cardState.ts`, and the chat's divider comes from `turnEnding` in `web/src/chat/Thread.tsx`. When either one gains a word, such as Delegated for a turn handed to other sessions, add it to the other in the same change. `web/src/cardState.test.ts` covers each card state.
