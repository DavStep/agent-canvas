---
title: "Keep note placement in rows keyed by block and attachment ids"
tags: [notes, layout, dragging]
author: agent
source: brief:k37f33939
---

A placed note stores ordered rows with one or two cells. A text cell holds Markdown. An image cell references its attachment id, so moving it keeps the same file, dimensions and resize preference. Target edits by block id and resolve imports against the current note when they finish. Pairing with an occupied row moves its other neighbour to an adjacent row in reading order. Narrow sheets stack a pair visually and restore it when widened.
