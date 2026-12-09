---
title: "Reuse a waiting updater when main advances to another release"
tags: [release, updater, verification]
author: agent
source: brief:k019b653c
---

A waiting updater keeps its original packaged build until the app quits normally. If canonical main has advanced, that updater checks the source again and rebuilds before installing. Record the currently staged version separately from the target on main. Point the existing post-quit verifier at the new release and identify the updater by PID so one normal relaunch can verify the latest archive.
