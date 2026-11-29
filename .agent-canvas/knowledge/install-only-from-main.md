---
title: "Install the app only from main, with the update script"
tags: [install, release, git, worktree]
author: owner
source: seed
created: 2026-11-29
updated: 2026-11-29
pinned: true
---

Build and install Agent canvas only from `main` in the main checkout, with `npm run update-app` (or `npm run install-app`). Never install from a side branch or worktree: merge the work into main first, so the next update cannot drop it.

The scripts refuse while the work ledger (`npm run work`) has pending work or a branch has commits main lacks, and name what would be left out. `--allow-unmerged` and `--allow-pending` are only for leaving that work out on purpose; say so when you use them. After merging new dependencies, run `npm install` in the main checkout before updating.
