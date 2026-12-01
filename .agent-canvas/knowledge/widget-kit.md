---
title: "Agent widgets and stage cards are drawn by one in-house kit; extend it, never add a chart or UI library"
tags: [widgets, agui, charts, motion, ui]
author: agent
source: session:3a1bf376-dc81-47b8-a480-9ba33d942eb3
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

The owner chose our own widget library over an outside one (no Recharts, Tremor or Framer Motion). The design is in `docs/widget-kit.md`, the code in `web/src/widgets/` (`kit/` for the shell, rows, figures, icons and motion hooks, `blocks/` for the block types), and the voice call's stage cards render through the same `CardView` inside a `.wk-shell.is-stage`. Add a new block to the kit and the gallery, not beside them.

Check a widget change in the gallery (`npm run widgets`: every fixture at chat 420, chat 640 and stage 300, with Replay and Change values). `gallery.browser.test.ts` fails on overflow, overlapping chart labels, uneven stat rows and console errors. Give every new block a fixture there, including the schema's longest strings.

Gotchas that bit release 1:
- `useArrival` keeps module state: a widget plays once per page, at most 8 at once. Tests that render many fresh widgets fill that cap, so call `forgetArrivals()` first. A widget made more than 10 s ago appears complete, unless the stage shows it for the first time.
- `useFlip` measures rows against their list, not the viewport, so a chat that scrolled doesn't make rows fly in.
- `NumText` only counts a figure whose text writes itself back exactly ("#0042" and "007" stay as written). When the words or units change, it jumps instead of counting.
- Motion lives only in `motion.css` ("widgets"), with tokens in `theme.css`. Under Reduce Motion, a changed figure only fades its tint.
- A chart item that counts by state carries a `tone`, so its slice matches the state dots. Without one, items take the series palette, which starts at blue, never the focus purple.
