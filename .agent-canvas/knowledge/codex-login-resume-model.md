---
title: "Check the Codex resume model separately from the next turn"
tags: [codex, acp, models]
author: agent
source: none
created: 2026-12-14
updated: 2026-12-14
pinned: false
---

For named Codex logins, codex-acp 2.12.1 sends thread/resume inside session/load before applying per-session config options. Set CODEX_CONFIG.model on the adapter process and share it only across chats with the same login and initial model. Native Codex accepts model directly on thread/resume. Test the resume request separately from the next turn, since a successful prompt can mask a model change during history loading. Exclude websocket warmups when checking which model handled a prompt.
