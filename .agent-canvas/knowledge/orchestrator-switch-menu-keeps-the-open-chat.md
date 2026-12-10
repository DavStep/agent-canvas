---
title: "The orchestrator ⇄ menu always lists the chat it was opened from"
tags: [orchestrators, accounts, menus]
author: agent
source: none
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

`projectChoices` drops saved conversations whose login is gone (signed out, key removed, profile deleted), but never the one the menu was opened from (`current`, passed as `origin.id` in `electron/main.ts`). Without it the menu had no checked row, keyboard focus landed on the first row and looked like the selection, and every row offered a new conversation, so picking one seemed not to change the chat. The kept row is checked, still opens, and its reason says the login is signed out. Picking an orchestrator with no conversation yet switches the chat in place to an empty one for it (`DraftConversation` in `web/src/chat/ProjectRouting.tsx`, held in `ChatScreen` per session): its row shows checked, the session's header actions and preview toggle hide, and the first message calls `projectTask` and opens the new conversation. There is no dialog for it; the owner asked for the switch to happen right away.
