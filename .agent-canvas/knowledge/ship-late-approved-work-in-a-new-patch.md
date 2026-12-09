---
title: "Ship late approved work in a new patch"
tags: [release, install, git]
author: agent
source: session:01a23777-b288-75f0-97ba-01ffa9b7c894
---

When the owner wants pending changes included after a release is published, preserve the old tag and land the requested work on canonical main. Check branch ancestry before marking an entry done. Publish an incremented patch and build counter from the same tracked tree, then run the updater from canonical main with the normal guards. A clean publication checkout can preserve unrelated local notes and mockups in canonical main.
