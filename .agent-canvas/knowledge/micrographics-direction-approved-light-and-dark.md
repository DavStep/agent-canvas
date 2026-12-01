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

- **Corner globe:** keep the shipped halftone globe with its tilted ring. The owner preferred it to the orbit-diagram redesign, so that rollout item is dropped. The mockup only draws a stand-in of it.
- **Provider characters:** use the shipped Creature portraits (typing while working, grey when idle), not dot-matrix figures.
- **Light theme status:** the app has no light theme yet. `theme.css` sets `color-scheme: dark`, and about 100 literal colours sit in `web/src/**/*.css`. A light theme means restating the base tokens and moving those literals onto tokens. It also needs a dark/light/system setting, and the JS-side inks (the three.js globe hex, canvas drawing) have to follow it.
- **Rollout order:** cards, chat header, zone header, rail usage, Activity head, Walkthrough card, Settings, empty states, infra chips. Surfaces owned by other chats wait for those chats.
