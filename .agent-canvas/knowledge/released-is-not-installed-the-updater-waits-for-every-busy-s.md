---
title: "Released is not installed: the updater waits for every busy session"
tags: [release, install, plans]
author: agent
source: session:93ff90e3-587f-4032-8a53-6c64d51c6894
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

A release chat can publish and stage a version (for example v0.1.10) while the Mac keeps running the old one. The staged updater installs only once the app quits normally, and any working session keeps it open. That includes newly started chats and the release chat itself. Never report or mark a plan step "installed" from a release outcome. Confirm from the /Applications bundle version. When the owner asks to install, tell them which sessions are holding the app open.
