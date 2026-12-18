---
title: "Review the outgoing dev history before publishing"
tags: [git, release, privacy]
author: agent
source: brief:kdf88cb15
---

Use dev in the primary checkout. Fetch origin/dev, review every outgoing commit and run the privacy check before pushing explicit refs. Never infer a missing release from a local build number. Compare published tag targets and installed builds separately, and preserve the reset baseline and earlier tags.
