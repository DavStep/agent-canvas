---
title: "Arrange zones moves project frames"
tags: [board, zones, layout, undo]
author: agent
source: none
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The owner wants scattered projects gathered with one click beside Fit. Arrange uses the measured zone frames, including resized zones and folded conversations. It prioritizes zones containing a pin or a chat needing the owner, then uses recent activity. Free board items keep their coordinates. Save the original stored positions for undo because overlap resolution can draw a zone somewhere other than its stored position.

Arrange leaves at least 64 board pixels between project frames so their headers read separately when zoomed out. The owner wants to be able to drag frames closer by hand. Keep the Arrange gap out of snapping, resize and overlap resolution.
