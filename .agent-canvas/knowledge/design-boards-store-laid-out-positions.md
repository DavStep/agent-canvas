---
title: "Design boards store laid-out positions; the main process lays out on every save"
tags: [design, mind-boards, mcp]
author: agent
source: session:4617429d-1a9f-4cb9-92b9-c4ab723a8545
created: 2026-12-10
updated: 2026-12-10
pinned: false
---

Version 3 design boards (auto layout, components and instances) are laid out in the main process on every save (`shared/designLayers.ts`, called from `electron/mindBoards.ts`): children's x/y, hug sizes and instance copies are written into the board. The editor, the screenshot page and `get_design_context` all read those stored values, so none of them runs a layout engine. Text has no fonts to measure there: its size is an estimate (`textSize`), so auto-width text is drawn `white-space: pre` and never wraps. Change layout rules in one place and check `e2e/design.spec.ts`'s screenshot, not just the unit tests.
