---
title: "Follow the updater process through Mac sleep"
tags: [install, verification, release]
author: agent
source: session:01a23777-b288-75f0-97ba-01ffa9b7c894
---

The update script's idle wait advances by iterations, so a verifier with a wall-clock deadline can exit while the updater is still healthy after sleep. Follow the new updater's PID and phase until it reports a terminal result or its process disappears. Before retrying, check the current state file and updater log for the terminal result, since a prior verifier may have stopped recording earlier.
