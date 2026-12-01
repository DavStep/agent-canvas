---
title: "Replies name chats by title; the app turns session ids into chips"
tags: [chat, orchestrator, prompts, markdown]
author: agent
source: session:18f5e5e9-8559-4f9c-9d25-9b4b4aeec0a6
created: 2026-12-01
updated: 2026-12-01
---

The owner disliked an orchestrator answer that ended in a collapsed `<details>` table of worker chat ids: unreadable, not clickable, and the `<details>` tags showed raw. The orchestrator prompt (`server/agent/project.ts`) asked it to "report the chat titles and IDs". It now names chats by title with what each owns and its outcome, and gives ids only when asked, because the chips under a delegated turn already open each chat. The canvas agent's prompt (`server/agent/prompt.ts`) says the same. For older or stray replies, chat Markdown turns a known session's id (`codex:<uuid>` or a bare UUID, in a code span or plain text) into a chip that opens its chat (`web/src/chat/sessionLinks.tsx`), and renders `<details><summary>` as a disclosure.
