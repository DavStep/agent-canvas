---
title: "Check uncommitted edits against a release with a temporary index"
tags: [git, release, install]
author: agent
source: session:01a23777-b288-75f0-97ba-01ffa9b7c894
---

When uncommitted work overlaps a release path, load the tag into a temporary index with `GIT_INDEX_FILE` and `git read-tree`. Check the binary diff against that index with `git apply --cached --check`. This confirms whether shelved edits can be reapplied without moving them or touching canonical main. Separately check pending ledger entries with Git ancestry and worktree status. A previously accepted override does not establish authorization for another install.
