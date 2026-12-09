---
title: "Every engine's card carries the finished turn's outcome, read by the chat's own rule"
tags: [board, chat, status, acp]
author: agent
source: session:acp:55405c55-5d7c-4fa3-96a7-3929d48d8973
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

A card picks Blocked, Plan ready, Unchecked or Question from `SessionView.outcome` and `askedInAnswer`; without them it falls back to Done while the chat's divider says Blocked. Claude and Codex cards get them from their transcript readers. ACP keeps no transcript the app can read, so its engine records them when a turn ends (`server/engines/acp/engine.ts` `turnEnded`) with `lastTurnOutcome` from `shared/turnOutcomes.ts`, the same rule the chat's badge and divider use. A new engine must do the same, and clear both when the next turn starts. Claude Code also starts turns with no prompt (a background task finishing). Over ACP v1 nothing announces them, so the engine treats model output with no prompt open as work (`Run.unprompted`). The work ends at the adapter's cost-bearing `usage_update` or after a quiet spell with no tool running, and that end records the outcome the same way.
