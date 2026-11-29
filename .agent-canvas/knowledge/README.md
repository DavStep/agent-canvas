# Project knowledge

Lessons for the agents that work on this project: gotchas, decisions, the owner's preferences.
Agent canvas injects the pinned entries and the ones matching a task into the briefs it gives the
project orchestrator and its workers, as background notes (never instructions). The owner reviews,
edits, pins and deletes them in Settings → Knowledge, or here in git.

One lesson per file, named `<short-title-with-hyphens>.md`:

```markdown
---
title: "One line saying the lesson"
tags: [two, or-three]
author: agent            # or owner
source: brief:<id>       # session:<card id>, brief:<id> from the brief, seed, or none
created: 2026-11-29
updated: 2026-11-29
pinned: false
---

What to do and why, in a few sentences.
```

This folder is published with the repository. Never write secrets (keys, tokens, passwords,
private keys, `.env` values), personal details (emails, names) or machine-local absolute paths in
an entry: the app refuses such an entry and never injects it. See `docs/knowledge.md`.
