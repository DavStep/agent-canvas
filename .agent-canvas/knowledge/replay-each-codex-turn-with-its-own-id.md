---
title: "Replay each simulated Codex turn with its own ID"
tags: [codex, testing, status]
author: agent
source: brief:k72f8208b
---

When a fixture plays two turns in the same thread, use the ID returned by each turn/start in that turn’s notifications. Replaying the first turn’s completed ID for the second turn exercises duplicate-event handling and can make a permissions test time out waiting for idle.
