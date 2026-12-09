---
title: "Build Chrome-page e2e fixtures on demoSnapshot with an explicit bridge"
tags: [e2e, verification, fixtures]
author: agent
source: session:ce137ac0-951d-4c16-9eef-e92232423c31
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

A Chrome-page e2e that stubs window.canvas with a catch-all Proxy (every unknown method returning an async null) hangs the page's main thread on load, so screenshots and evaluate never return; noteHandoff.spec.ts fails this way on main. Copy failedStartNotice.spec.ts instead: demoSnapshot(now), serveBoard(page) and a plain bridge object listing only the methods the scenario needs. e2e/orchestratorHeader.spec.ts is a small example that opens a project orchestrator chat. The canvas_browser app_launch tool only builds from the session's own folder, not a side worktree.
