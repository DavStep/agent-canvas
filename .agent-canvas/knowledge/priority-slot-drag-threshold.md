---
title: "Cross the drag threshold when testing priority cards near the grid edge"
tags: [board, layout, testing]
author: agent
source: brief:k56a707d8
---

A pinned card returning to the grid can land in a priority slot only three pixels from its parked position. Move far enough to start the drag and wait for the dragging state before moving back to the intended drop. Test both ordinary and marked, pinned cards through resize, reload, Tidy and overview transitions.
