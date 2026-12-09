---
title: "The long command run e2e fails on main"
tags: [e2e, verification, chat]
author: agent
source: session:a10c4ec6-0ccb-4dc3-9401-eda9809ab8eb
---

As of main 989cf73, the e2e test "a long command run stays compact and opens to the failed command output" times out waiting for the demo-codex card, with or without local changes. Do not read that failure as a regression from a chat change. Use "preview: Live work shows the picked edit" (it saves e2e/shots/preview-1440.png) to check tool rows instead. app_launch with build "dev" accepts only the session's own folder, so a worktree's build is checked through the e2e demo.
