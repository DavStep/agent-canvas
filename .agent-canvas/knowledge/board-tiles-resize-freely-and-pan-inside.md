---
title: "Board tiles resize freely and pan and zoom inside; never tie their height to the board"
tags: [mind-boards, design, canvas, tiles]
author: agent
source: session:4617429d-1a9f-4cb9-92b9-c4ab723a8545
created: 2026-12-11
updated: 2026-12-11
pinned: false
---

The owner rejected the first board tile: its height followed the board, so it kept a fixed ratio, and the board only fitted inside it with no way to move around a large board. A tile now keeps the owner's width and height (`<board>.tile.json`), and the board pans and zooms inside it (`BoardEditor.tsx`). A pinch over the tile zooms the board, never the canvas. The wheel and a drag on empty space go to the board only while it runs past the tile, and to the canvas otherwise; `usePanZoom` holds that wheel rule. Keep both halves when changing the tile or the canvas's wheel handling, and check `fusedBoard.browser.test.ts`.

The owner also found dragging illogical: a press grabbed the innermost layer (the image inside a screen's holder frame) and a drag on a big background frame moved that frame. Presses now pick as a design tool does (`pick`: the outermost layer inside a top-level frame, deeper by double-click, ⌘-click for the layer itself), and a frame with layers moves by its name, not its empty space. Owners draw whole boards on one background frame, so test with that shape.

The owner chose Figma's convention: a plain drag on a board's empty space draws a selection box (Shift adds), and Space-drag, the middle button or the trackpad pans. Keep it that way.
