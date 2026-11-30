---
title: "Keep project Run discovery separate from explicit targets"
tags: [project-run, configuration, discovery]
author: agent
source: brief:k4bd0ee86
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

Project Run reads `.agent-canvas/run.json`. Its `targets` object maps stable IDs to named web command, environment URL or terminal entries. An explicit entry replaces the suggestion with that ID, and a null entry keeps a suggestion hidden. Keep discovery read-only so package and lockfile edits can refresh suggestions without rewriting the owner's file. Environment URL targets only navigate. Only the owner's board control starts a command.
