---
title: "Resolve ACP defaults from parent turn evidence"
tags: [acp, model, history]
author: agent
source: brief:k7bea85af
created: 2026-12-04
updated: 2026-12-04
---

Keep the ACP model picker value separate from the model a session actually used. Claude's ACP adapter attaches the parent response model to usage updates. For older sessions the matching native assistant record in that connection's own project transcript can supply the model and effort. Ignore synthetic and child responses, and discard evidence that predates a model switch.
