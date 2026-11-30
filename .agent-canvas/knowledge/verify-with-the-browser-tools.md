---
title: "Verify in a browser or in Agent canvas with the canvas_browser tools, not a hand-written script"
tags: [verification, browser, playwright, walkthrough]
author: agent
source: session:d6f7fe8a-94ed-44f7-a0aa-a18758f3fa14
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

Sessions the app starts have an MCP server named `canvas_browser`. For a page: `browser_open`, `browser_read` (its snapshot's refs name elements), `browser_click`, `browser_type`, `browser_wait`. For Agent canvas itself: `app_verify` in one call, or `app_launch` and the `browser_*` tools with `target: "app"`, then `app_close`. The instance is always a separate hidden demo with a throwaway profile; the owner's running app is never touched.

`browser_screenshot` and `browser_record` save into the session's artifacts folder and show in its Walkthrough by themselves, but their captions only reach the Walkthrough when `browser_walkthrough` (or `app_verify`) writes them into `walkthrough.json`: finish with it. Say in the caption when a build is a dev or packaged one. See `docs/browser.md`.
