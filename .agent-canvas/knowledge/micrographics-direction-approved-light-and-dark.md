---
title: "Micrographics direction approved for both light and dark; keep the shipped corner globe"
tags: [ui, theme, micrographics, decision]
author: agent
source: none
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

The owner approved `mockups/artstyle-full.html` as the direction for the whole app, in **both** themes: Nightdesk dark and a light theme, with the same layout and marks in each. Open the light theme with `?theme=light`.

- **Globes:** keep the original planets everywhere: the corner globe (`idleGlobe.ts`) and an orchestrator card's globe (`boardGlobes.ts`). Never redraw them as orbit diagrams or as stand-ins. The mockup runs the app's own globe code from `mockups/vendor/globes.js`. Rebuild that file when the globe code changes.
- **Zone icons:** the owner picked option A, a 5 × 5 dot plate per icon with the unlit dots faint in the zone's hue. It ships in `ZoneMark.tsx` (`ZONE_DOTS`) with styles in `micro/micro.css`; `artstyle-full.html` S / 14 keeps the same patterns. Layers is a small cap over a bar, because a diamond over a tray read as a face.
- **Provider characters:** use the shipped Creature portraits (typing while working, grey when idle), not dot-matrix figures.
- **Light theme status:** the app has no light theme yet. `theme.css` sets `color-scheme: dark`, and about 100 literal colours sit in `web/src/**/*.css`. A light theme means restating the base tokens and moving those literals onto tokens. It also needs a dark/light/system setting, and the JS-side inks (the three.js globe hex, canvas drawing) have to follow it.
- **Rollout order:** cards, chat header, zone header, rail usage, Activity head, Walkthrough card, Settings, empty states, infra chips. Surfaces owned by other chats wait for those chats.
