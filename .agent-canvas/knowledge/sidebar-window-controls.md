---
title: "Windowed and fullscreen sidebar controls"
tags: [sidebar, window-controls]
author: agent
source: none
created: 2026-11-30
updated: 2026-12-14
pinned: false
---

In a normal window, keep the macOS traffic lights and Sessions toggle together in the glass title tab. In native fullscreen, the rail reaches the top of the window. Sessions becomes its first regular button, above Board, and retains the drawer’s open or closed state when switching modes.

In fullscreen, center the Sessions heading vertically beside the toggle. Adjust the top margin of `.sessions-summary` independently so the rail and its buttons keep their positions.

The sidebar glass meets the window top with a straight edge in every state: the owner had the 32px inside curve (`--corner`) at the top of the open drawer removed, and a later fullscreen change brought it back by restoring an older `clip-path` wholesale. Only the folded title tab rounds into the rail, below the top edge. When editing `.board-navigation::before`, change it in place rather than copying an older shape; the e2e test 'the sidebar meets the window top squarely' fails if the curve returns.
