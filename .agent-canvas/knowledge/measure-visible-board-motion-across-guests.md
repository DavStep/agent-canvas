---
title: "Track visible camera movement when profiling a board with a live guest"
tags: [project-run, camera, performance]
author: agent
source: brief:k4ec1dd95
---

Drive a wheel burst from the board across the preview at fractional zoom and reverse direction. A game can keep presenting new frames while the board stops receiving wheel deltas. Track the card header in captured frames alongside guest draws, the final persisted camera position and compositor timing. Include a sample where the pointer lands within a fraction of a pixel outside the embedded document, and verify that a fresh gesture inside the game stays there.
