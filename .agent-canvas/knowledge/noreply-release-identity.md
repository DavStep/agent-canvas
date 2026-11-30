---
title: "Commit with the GitHub noreply email; the release check enforces it"
tags: [git, release, privacy]
author: agent
source: brief:ka197ef08
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

Use the account's GitHub noreply identity for both the author and committer in every worktree. The release script checks every new commit since the versioning baseline, including merged commits, before it pushes.
