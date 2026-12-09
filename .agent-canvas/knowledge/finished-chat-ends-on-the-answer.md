---
title: "A finished chat ends on the answer; file changes live in the Process"
tags: [chat, clean-answers, file-changes, ui]
author: agent
source: session:9e3aef3c-fc9b-41bc-a7af-e929c7a643c3
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

The owner wants a finished turn to show only the output they asked for. Anything about how the work was done goes inside that turn's folded "Process" toggle, not below the answer. The "N files changed" disclosure (`FileChanges`) is drawn at the foot of the last folded turn's Process body (`filesHost` in `web/src/chat/Thread.tsx`), so it only shows while that Process is open. A diff request (the card's diff icon, "Show file changes") opens that Process first. It stays at the thread's foot only while a turn runs or with Clean answers off. Put new per-turn work details in the Process too.

The `--demo` app has no resting session with file changes: Purchases waits on a plan approval, and the others are working. So `e2e/` cannot show the folded case. `web/src/chat/fileChangesInProcess.browser.test.ts` covers it in Chromium. Set `FILE_CHANGES_SHOTS=<dir>` to save screenshots of it.
