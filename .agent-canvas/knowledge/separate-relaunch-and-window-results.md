---
title: "Track installed-window checks separately from archive verification"
tags: [verification, release, updater]
author: agent
source: brief:run-57162288
---

An existing updater verifier may overwrite its report when the installed archive is confirmed. Give a later window check its own status file, wait for the earlier checks to exit, then merge only observed menu results into the walkthrough. Confirm the new process owns the installed archive and the real profile. Keep isolated picker results separate from visible menu evidence.
