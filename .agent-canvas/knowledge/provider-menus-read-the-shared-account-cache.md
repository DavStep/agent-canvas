---
title: "Provider menus read logins through the shared account cache"
tags: [accounts, orchestrators, providers, performance]
author: agent
source: none
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

The orchestrator ⇄ menu and the composer's Worker menu (`projectChoices` in `electron/main.ts`) read every login once per open through `accountReader.read('due')`, the same cache Settings → Account and the rail use. Do not call `engine.account()` per row there: each Claude call starts a fresh Claude Code process, and the old code made up to three such reads in sequence per provider with no timeout, so the menu sat on "Checking provider options…" and could disagree with Account. Start paths (`agentStatus` without a known account) still read fresh. A login that could not be read gets "Could not verify your …" from `connectionBlock` (`server/agent/projectChoices.ts`), never "Sign in", because Account shows it as unverified, not signed out. The page keeps each menu's last rows and shows them while it reads again.
