---
title: "Delegated briefs carry a hidden marker; prompts render as Markdown"
tags: [chat, briefs, markdown]
author: agent
source: session:3865acd2-143d-4bbe-b7af-5379051fda03
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

A prompt the orchestrator or the canvas agent sends starts with one hidden line, `<!-- agent-canvas:brief {"from":…,"title":…} -->` (`shared/brief.ts`), so the chat shows it compact (`BriefItem`: sender, ask, 3-line summary, "Show full brief"). The marker is added at delivery (create_chat direct send, continue_chat fallback, `ChatControl.sendNow` for non-owner senders, queued-run delivery in `electron/main.ts`, `delegateTask`). Queued run prompts stay unmarked, because they are shown, edited and amended by appending. `promptLine` strips the marker, so titles and cards never show it. Tests that compare exact sent text must expect `markBrief(...)` or compare after `stripBrief`.

The summary is the brief's `Summary:` first paragraph. A `summary` tool argument on create_chat, continue_chat and start_task becomes that paragraph (`withSummary`). Without one, the summary is the first prose paragraph.

The owner's messages render through the same safe Markdown as answers, with `breaks` so single newlines stay. The renderer keeps a numbered list across blank lines, resumes it with `start` after a paragraph, and nests indented lists, paragraphs and code inside items. Chat buttons have no global reset, so a new `<button>` needs `border: 0; background: transparent`.
