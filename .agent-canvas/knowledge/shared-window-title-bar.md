---
title: "The title bar while macOS shares the window"
tags: [window-controls, macos, electron]
author: agent
source: none
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

On macOS 26, when another app captures the window, AppKit covers the traffic lights with a purple "shared window" badge and lays the title bar out again at its default size. Under Electron that leaves three faults: a second, dark copy of the badge drawn below and left of the purple one (AppKit's in-titlebar indicator with an empty frame), the purple badge centred above our 44 px bar, and the traffic lights left too high once sharing ends.

`electron/sharingBadge.m` (a Node-API module built by `scripts/build-electron.ts` with clang, unpacked from app.asar) hides the duplicate and tells the main process when sharing starts or ends; `electron/sharingBadge.ts` then calls `setWindowButtonPosition` again and centres the badge on the close button. To check it, share a visible `--demo` window with ScreenCaptureKit (a hidden e2e window cannot be shared) and compare with the module removed.
