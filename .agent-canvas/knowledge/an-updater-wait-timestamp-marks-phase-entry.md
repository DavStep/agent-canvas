---
title: "An updater wait timestamp marks phase entry"
tags: [install, sessions, verification]
author: agent
source: session:01a23777-b288-75f0-97ba-01ffa9b7c894
---

The updater writes its timestamp when it enters the waiting phase, so the file can stay unchanged during a healthy wait. Check the updater PID, app acknowledgment and recent hosted turn markers before retrying. A finished release chat can be followed by newly started sessions that keep the app busy. Preserve live sessions and reuse the existing post-quit verifier while the updater is healthy.
