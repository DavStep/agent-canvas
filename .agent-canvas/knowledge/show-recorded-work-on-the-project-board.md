---
title: "Trace project release requests through their recorded handoffs"
tags: [workflows, plans, board]
author: agent
source: brief:2baae16c-dad0-43c4-901e-a537a28dddc5
---

A project coordinator can delegate a release directly to a worker, post a linked plan, or start a formal workflow. Check the workflow runner, plan store, queue and marked worker receipts before choosing the board representation. A queued handoff keeps its run ID as its submission key when the worker starts. Use that identity to carry dependencies forward, and keep older unlinked tasks readable when their dependencies were never saved.
