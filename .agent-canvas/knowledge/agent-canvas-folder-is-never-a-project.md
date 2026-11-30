---
title: "A project's .agent-canvas folder is never a project; a session's folder is where it started"
tags: [zones, knowledge, sessions]
author: agent
source: brief:kf1c70afe
created: 2026-12-01
updated: 2026-12-01
---

A `cd` in Claude Code's Bash persists: after it, the transcript's `cwd` and Claude Code's live session file report the new folder. A session that ran `cd <project>/.agent-canvas/knowledge` to write an entry got its own "knowledge" zone and an orchestrator draft. The board and the resume path now take a session's folder from where it started (the app's start record, else the transcript's first `cwd`) or the `.claude/worktrees/<name>` it moved into, never a subfolder; anything under `.agent-canvas/` is the project (`shared/projectRoot.ts`). Workers start in the project root or its worktree. Write knowledge files by their full path; never `cd` into the folder.
