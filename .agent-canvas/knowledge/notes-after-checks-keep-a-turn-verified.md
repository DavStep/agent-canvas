---
title: "Notes written after the checks keep a turn verified"
tags: [outcome, unchecked, verified, cards, chat]
author: agent
source: session:8d66ba08-1fb0-4e07-8dbe-b353927597a8
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

A finished turn reads Changed · verified (Done) only when a check passed after its last change (`turnFacts` in `shared/outcome.ts`); otherwise the card and the chat's closing divider say Unchecked. Agents here write a knowledge entry, a memory, `WORK.txt`, a changelog line or `walkthrough.json` after their tests, as AGENTS.md asks, so every such turn used to read Unchecked although its checks passed.

Writes whose every file is a note (`.md`, `.mdx`, `.txt`, `walkthrough.json`, anything in a `verify-` scratch folder in the temp directory, the session's artifacts or `.claude`) count as a change but do not move the last change past a check (`isNoteFile`). A command write counts as a note only when every file it names can be told and is a note: redirect and `tee` targets, all plain words of a `sed -i`. Anything else (a patch, git, an unquoted sed script) stays code. Edit steps therefore carry their file paths: Claude's `file_path`, Codex's `changes[].path`, a chat row's diff paths.

Reading git is not landing work: `git merge-base`, `git tag --sort` or `git tag -l` used to mark read-only turns as changed. `npm version` lands (a release bump after the checks), it is not a change.
