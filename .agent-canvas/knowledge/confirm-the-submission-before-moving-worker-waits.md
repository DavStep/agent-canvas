---
title: "Confirm the Codex submission before moving worker waits"
tags: [queue, recovery, providers]
author: agent
source: brief:k720b1582
---

Codex allocates a native thread before accepting its first message. Save the allocation intent, native thread ID and submission ID at their respective boundaries. A lost acknowledgment can be reconciled against the first native turn's client message ID. Move the edges still waiting at acceptance and record the confirmed target in the same queue save, so relaunch can replay the workflow binding before judging any late source answer.
