---
title: "Anchor dropdowns to their triggers in the browser’s top layer"
tags: [dropdowns, keyboard, board-zoom]
author: agent
source: brief:k7c662ba2
---

Use Dropdown for value choices and MenuSurface for command lists. Give an anchored popover an explicit CSS anchor on its trigger. In Chromium a popover can open and accept keyboard input while its unanchored surface sits at the window origin. Check the trigger and popup coordinates at the lower-right window edge and on a zoomed board. Keep Project Run commands on their original buttons so keyboard activation preserves the trusted owner click.
