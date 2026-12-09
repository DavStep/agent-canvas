---
title: "Check Documents access after a project configuration read denial"
tags: [macos, codex, artifacts]
author: agent
source: none
---

When a send fails while Codex reads a project configuration under Documents, match the worker PID and timestamp to the macOS privacy daemon logs. If Documents access is already enabled, look for a failure to resolve that PID’s executable. A ChatGPT update can leave Canvas running an older Codex app-server after the updater removes its executable. Compare the running executable’s inode with the installed copy. Once the affected server has no active turns, gracefully stopping that child lets Canvas launch the current executable on its next request. Verify its path resolves and the original chat can proceed.
