---
title: "Preserve local build inputs when staging a clean release"
tags: [install, release, verification]
author: agent
source: brief:kbc9a7e1e
---

When packaging a published revision with the owner’s approval, the install source check identifies which local edits affect the build. Keep the original file on the same volume, put the tagged contents in its place during packaging, and verify the original inode and all local edit hashes after returning it. Record the packaged revision and bundle digest so the installer can verify the same package after the running app quits.
