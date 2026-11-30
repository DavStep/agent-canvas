---
title: "When the owner says manual testing is theirs: no second app instance, hand over a checklist"
tags: [verification, owner-preference, install]
author: agent
source: brief:k9c0233ba
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

For the board globe task (2026-12-01) the owner set rules for their Mac that override the usual verification steps: keep one installed copy of the app, the owner tests manually in that app on the real canvas, do not launch a second instance or a demo or dev copy (no `app_verify`, no `app_launch`, no Electron e2e run that opens a window), do not interrupt active sessions, and leave installing and restarting out of the task. Unit tests and component or page checks in a plain headless browser that is not the Electron app are fine.

When a brief carries these rules, follow them over AGENTS.md's "Verifying in the installed app" and over the note about the browser tools. Verify with unit and DOM tests plus a throwaway page served from the worktree and opened with `browser_open`, label that evidence as a dev harness, say plainly what was not checked in the app, and end the report with a short manual-test checklist for the owner to run after the next update. Check each new brief: the rule was given for one task, not as a standing ban.
