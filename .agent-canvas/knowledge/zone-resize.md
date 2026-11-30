---
title: "Keep saved slots when reflowing a resized zone"
tags: [canvas, zones, layout]
author: agent
source: session:01a22c34-e6c1-7533-9b55-e69819de3323
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

A zone stores a preferred width and minimum height in board pixels. Wrap the visible card slots in reading order as the width changes. Keeping that projection separate from the saved slots lets fitting the zone to its contents restore its original arrangement. A manual card drop uses the columns the owner sees. Thread notes can sit below their source card when a neighboring column would exceed the available width.
