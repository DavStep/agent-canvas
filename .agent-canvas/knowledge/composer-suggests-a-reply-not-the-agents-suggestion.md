---
title: "The composer offers what the owner would say; an answer's Suggestion stays in the thread"
tags: [chat, composer, suggestions]
author: agent
source: session:acp:55405c55-5d7c-4fa3-96a7-3929d48d8973
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

The owner wants two kinds of suggestion kept apart and never shown twice. An answer's "Suggestion:" paragraph is the agent proposing what else could be done; it is drawn in the thread only. The composer's ghost text is a message the owner might send: first the provider's own guess (`ChatState.nextPrompt`, from Claude Code's `prompt_suggestion`, Codex's `thread/prediction/updated`, and ACP's unstable `prompt_suggestions_update`, which needs the `session.promptSuggestions` client capability and the SDK's unstable entry), else an owner-voice line such as "Go ahead with your suggestion" (`web/src/chat/composerSuggestion.ts`). A guess that only repeats the Suggestion paragraph is dropped.
