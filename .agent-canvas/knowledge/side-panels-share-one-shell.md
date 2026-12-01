---
title: "Side panels share the chat dock's shell and slide: use .side-panel"
tags: [ui, motion, panels]
author: agent
source: brief:k74818ca5
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

Anything that opens at a side of the window (chat dock, explorer and its file, docked previews, activity log) is a `.side-panel` (`web/src/sidePanel.css`; add `.is-right` on the right). It floats 8px in from the window with the chat's corners, glass and header, and slides from its side on the chat's tokens (`--t-chat-enter`, `--t-chat-exit`, a 90 ms fade under Reduce Motion), reversible mid-way because it is a transition. Left panels overlay the board instead of pushing it, so the board never jumps; Fit uses `exposedLeft` and the globe steps past via `--left-stack`. Do not reintroduce the liquid-window seed or `--dock-open` width docks for side panels. The headless capture of the real page needs a bridge Proxy fallback and CSS loaded in `main.tsx`'s order (boardShell.css after chat.css), or margins differ.
