---
title: "Keep the Run picker readable at board zoom"
tags: [board, project-run, dropdown]
author: agent
source: brief:k4bd0ee86
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

The Run picker uses a native popover in the top layer with a CSS anchor on its zone toolbar. Give each zone its own anchor name so a second project cannot claim the first project's menu. Check the trigger and menu bounds with the board zoomed out and near a viewport edge. The menu should track the trigger while its text stays at interface size.
