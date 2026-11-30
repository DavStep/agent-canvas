---
title: "Workflow steps ride the run queue; the runner only holds and judges"
tags: [workflows, runs, queue, links, scheduler]
author: agent
source: none
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

A workflow run (`docs/workflows.md`) queues each step as an ordinary planned session with `after` edges, so max running, usage limits, the board's links and relaunch all come from `server/runs`. Never give the runner its own timer or start path. To stop the queue from starting a step it considers ready (the owner's look, a failed upstream, a usage limit), set `RunStore.setHold`; to drop a skipped step from the chain, rewrite its downstreams with `RunStore.setAfter`. A step's prompt is filled at send time through the scheduler's `compose`, so it sees the latest answers. A step is judged by its last `Step result: done | failed: <why>` line; a turn without one counts as done. In the demo, `[demo fail: <Step title>]` in the task makes that step fail once, which is how the e2e test exercises Retry, Skip and Stop.
