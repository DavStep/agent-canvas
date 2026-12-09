---
title: "Check removed code in the installed archive"
tags: [install, release, verification]
author: agent
source: session:01a23777-b288-75f0-97ba-01ffa9b7c894
---

For a feature removal, look for its entry point, handler and saved-setting key in the installed app's renderer and Electron resources. Run the same archive scan against the older installed bundle first to confirm it finds the feature before checking the staged and relaunched builds. Record the embedded source checkout and revision, the running archive inode and the staged-copy cleanup separately from the removal check.
