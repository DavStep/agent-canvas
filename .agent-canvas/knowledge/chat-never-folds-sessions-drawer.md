---
title: "Opening a chat never folds the Sessions drawer or hides the board top bar; the chat yields width instead"
tags: [board, sidebar, chat, layout]
author: agent
source: session:617bdce1-591f-4a7f-be52-a054692624cb
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

The owner runs the app zoomed (about 144%) with a wide chat, so the board column beside the chat can fall near 400 CSS px. The drawer's Auto fold and the top bar used to follow the `board-shell` container width, so opening a chat folded the drawer and hid the top bar; the owner reported that as a bug. Auto now folds by window width (`@media` in `boardShell.css`: 630 px with no chat, 922 px with a chat open), and while the drawer shows, `--panel-spare` adds the drawer width so the chat narrows (down to 380 px) to leave the canvas 320 px. Folding the drawer gives the chat its dragged width back. Below 470 px the top bar keeps the breadcrumb and Search shrinks to its icon. To reproduce it in e2e, zoom the window with `webContents.setZoomFactor(1.44)`. The `settled()` helper can hang after a drawer toggle in a zoomed hidden window, so poll for the expected width instead.
