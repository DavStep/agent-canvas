---
title: "Check the published tag and the installed bundle separately before a patch"
tags: [release, install, coordination]
author: agent
source: brief:ka197ef08
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

A chat can publish a patch while the Mac still runs the previous build. Compare the GitHub Release, main, the installed bundle version and build number, and the updater state before choosing a version. If another chat already published the expected tag, use the next free patch for later changes. If the same changes are already published, use that release. A timed-out updater needs a new run.
