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
- **Zone icons:** keep the shipped line icons (`ZoneMark.tsx`) unchanged. The owner chose "no change". A dotted 5 × 5 version briefly shipped and was reverted; it had also changed the zone list in the collapsed left panel, which must stay as it is. The narrow left column (the navigation icons and the usage rings, shown when the Sessions drawer is closed) also stays as shipped, and the mockup draws it that way. `artstyle-full.html` S / 14 keeps the dotted options for reference only. Name the options in a preview by their on-screen labels, so that "A" cannot be read as the first panel.
- **Provider characters:** use the shipped Creature portraits (typing while working, grey when idle), not dot-matrix figures.
- **Light theme status:** the app has no light theme yet. `theme.css` sets `color-scheme: dark`, and about 100 literal colours sit in `web/src/**/*.css`. A light theme means restating the base tokens and moving those literals onto tokens. It also needs a dark/light/system setting, and the JS-side inks (the three.js globe hex, canvas drawing) have to follow it.
- **Rollout order:** cards, chat header, zone header, rail usage, Activity head, Walkthrough card, Settings, empty states, infra chips. Surfaces owned by other chats wait for those chats.
- **Icons stay line icons everywhere:** the navigation, + New session, search, zone header actions, card activity lines and Settings keep the shipped line icons. Don't swap them for dot pictograms (`DotGlyph`). The owner likes the hatched divider lines, though.
- **Usage rings stay as shipped** (`SubscriptionRings.tsx`): 33 px, with the portrait at 25 × 18 inside. Don't redraw them larger with a smaller creature.
- **No identity barcodes:** the owner couldn't tell what the session-id dot-and-dash strip was, so it is dropped from cards and the chat header. `DotBarcode` stays unused.
