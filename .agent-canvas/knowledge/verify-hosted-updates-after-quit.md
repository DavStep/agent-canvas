---
title: "Verify a hosted update after its release chat finishes"
tags: [release, install, verification]
author: agent
source: session:01a22e8c-2519-7671-931b-4c0fa718c213
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

The installed app counts its own active release chat as a busy session. Check the updater state, process and log before starting another run. A waiting updater rebuilds main if the checkout changes before the app quits. For a release hosted by that app, leave a read-only post-quit check that records the installed bundle version and build number in the session walkthrough. A packaged copy or a published tag alone cannot confirm installation.
