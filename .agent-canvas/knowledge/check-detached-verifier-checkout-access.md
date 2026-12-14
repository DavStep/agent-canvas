---
title: "Check checkout access from the detached verifier itself"
tags: [release, install, git]
author: agent
source: brief:k72f8208b
---

A detached post-install verifier can read the app bundle and its logs while Git receives “Operation not permitted” inside the checkout. Record the running build and real profile independently of restoring shelved edits. If checkout access fails, note the Git command that failed and keep the stash reachable. In an authorized checkout, compare each path’s stash base, saved index and worktree with its current versions before restoring missing edits.
