---
title: "Walkthrough evidence: grouping and zoom rules are pure, and the tab can be checked in a plain browser"
tags: [artifacts, walkthrough, verification]
author: agent
source: session:839cd5a6-ef7d-4ec0-a1ae-4d1b5541928c
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

How the Walkthrough tab lays out evidence and how its viewer zooms live in `web/src/artifacts/evidence.ts`, with tests beside it. Listed media come first in the session's order. What the app only found follows, tiny crops and near-blank pages (`compact`) last, behind a disclosure that is collapsed when it holds more than four. A `walkthrough.json` that lists no media is drawn like no manifest at all: the first four found items show, the rest sit under "More evidence". Never leave the Evidence section with only a collapsed disclosure. The viewer steps through items in the drawn order, so change the order in one place.

A plain scroll zooms the viewer at 0.002 per pixel and a pinch (a wheel with `ctrlKey`) at the board's 0.01, both capped per event. At the earlier 0.008 a normal two-finger swipe ran straight to the 8x limit.

When the owner's rule forbids a second app instance, the tab can still be checked in a headless browser: serve a throwaway Vite page from outside the repo that renders `WalkthroughTab` inside `ArtifactsContext`, rewrites `canvas-media://artifact/` in `shared/artifacts.ts` to a local media route with a transform plugin, stubs `window.canvasArtifacts`, and repeats the chat screen's button reset (`:where(.chat-screen) button` in `chat.css`), without which tiles show default button borders. Posters and the native file menu need Electron and are not covered that way; say so in the evidence.
