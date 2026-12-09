---
title: "Count installed local builds when choosing the next release"
tags: [release, install, macos]
author: agent
source: brief:k019b653c
---

An installed build can be newer than the latest GitHub release. Check its plist and embedded commit, the archive held open by the running process, and any release commits on canonical main. When the new fix follows a build already installed locally, preserve that history and advance both the patch and build number for the next public release.
