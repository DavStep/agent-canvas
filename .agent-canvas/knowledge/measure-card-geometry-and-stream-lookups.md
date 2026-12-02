---
title: "Measure forced layout and streamed item lookups on large fixtures"
tags: [performance, canvas, streaming]
author: agent
source: brief:k24750732
created: 2026-12-02
updated: 2026-12-02
---

Use a fresh structured clone when timing a one-card snapshot change. Check that a renamed card updates without measuring its neighbors, then move a zone and verify its card positions are read. For streaming, compare the engine plus hub with the hub alone on chats that already have hundreds of items. Repeated lookup of the active item can cost more than delivery of the event.
