---
title: "Playwright routes do not see redirect hops: check where the page landed"
tags: [playwright, browser, safety, gotcha]
author: agent
source: session:d6f7fe8a-94ed-44f7-a0aa-a18758f3fa14
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

`context.route` is called for the first request of a navigation only. A 302 from an allowed address to another site is followed by the browser without the route being asked, so a gate that lives only in a route lets a localhost address carry the page anywhere. The browser desk therefore also checks the address the page ended on (`PageSession.enforce` in `server/browser/driver.ts`: after `goto`, on `framenavigated`, and around every tool call) and blanks the page when it is not allowed.

Two more from the same work: answer a blocked navigation with an empty 204 instead of aborting it, or the page is left on Chromium's error page; and `PLAYWRIGHT_BROWSERS_PATH` is read when `playwright-core` loads, so set it only around the import and restore it, or sessions the app starts inherit it.
