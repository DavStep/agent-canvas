---
title: "Capitalize Codex titles derived from prompts"
tags: [codex, titles, chat]
author: agent
source: none
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

An unnamed Codex thread can have the first message in both the SQLite `title` and `preview` fields. The app-server exposes the fallback as `preview`. Capitalize the preview when displaying it as a title so cards and chat headers agree. Preserve explicit names and the message text as written.
