---
title: "Check for superseded drafts when a waiting update spans a later release"
tags: [release, permissions, verification]
author: agent
source: brief:run-57162288
---

When another worker lands the completed feature while the updater waits, compare the held draft, the original base and the new tracked file before restoration. Keep the older draft in private recovery storage if the file has advanced. Verify the installed archive against the final revision and coordinate any window checks so only one verifier uses the app at a time.
