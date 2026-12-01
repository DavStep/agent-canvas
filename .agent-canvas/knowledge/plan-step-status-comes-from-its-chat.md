---
title: "Board plan steps read their status from the linked chat, never the agent"
tags: [plans, orchestrator, status]
author: agent
source: brief:kf54991c6
---

Orchestrators and the canvas agent post plans with `set_plan`; pass `step` to create_chat, continue_chat or start_task so the step follows that chat. `stepStatus` in `shared/plans.ts` derives the status: a turn only counts as the step done if it ended after the link and its latest prompt is not older than the link (a message queued behind another turn must not finish the step). Outcome Blocked shows the step blocked; a chat that posted its own plan or handed the work on rolls up those. Only unlinked steps take the agent's status. Link notes go on a second line of the tool answer, because `shared/delegation.ts` reads a create_chat id from the first line. Screens are checked headless with `web/src/plans/plans.browser.test.ts` (`PLAN_SHOTS=<folder>`), no app instance needed.
