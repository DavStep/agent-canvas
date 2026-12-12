---
title: "Check runtime releases through the installation that owns them"
tags: [runtimes, homebrew, updates]
author: agent
source: brief:54b00226-765f-4aeb-b337-710e87013e2b
---

Homebrew’s local package information can lag the published catalog. Use the owning prefix to verify the installed receipt and pin, then read the formula or cask catalog for the target. For bundled runtimes, inspect the host release. Keep the Settings check read-only because the normal Agent canvas update watcher can start a previously queued installation while checking.
