---
title: "Keep the live Run guest in the card’s compositor tree"
tags: [project-run, electron, board]
author: agent
source: brief:ed0995cf-d8b3-4b99-b5ff-5037bc2c2fb0
---

Electron destroys a webview’s guest when its element disconnects. Keep the isolated game inside the app-owned blank frame and move that frame with moveBefore when docking or changing tiles. Measure guest alignment during camera updates, including direction reversals, and use a moving in-game counter during unrelated drags. A settled screenshot misses both the native placement delay and a guest frozen during the drag.
