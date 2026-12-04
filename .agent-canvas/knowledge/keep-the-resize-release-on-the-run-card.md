---
title: "Keep the resize release on the Run card"
tags: [project-run, resize, input]
author: agent
source: "Owner follow-up to brief:run-89bd1322"
---

During a locked phone resize, the game can grow beneath the pointer before release. In an isolated cross-site renderer this could leave the host with a visible draft size and no saved frame, even after it had captured the pointer. Keep the guest rendering and exclude its viewport from pointer hit testing only while a resize draft is active. Check saved geometry after release, then click just beside the rounded grip.
