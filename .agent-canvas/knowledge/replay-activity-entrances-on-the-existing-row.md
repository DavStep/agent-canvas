---
title: "Replay a live activity entrance on the existing row"
tags: [board, animation, performance]
author: agent
source: brief:843f08c8-2fe6-42f8-b177-f40575fc6b49
---

A changing React key on the current activity line made each text update replace a list item. On the populated board this cost two long document layouts during a short pan. Keep the row mounted and alternate equivalent CSS animation names when its text changes. Check that rapidly updated text still replays the entrance and that a duplicate snapshot leaves the active animation alone.
