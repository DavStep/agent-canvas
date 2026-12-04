---
title: "Keep the card pin in the corner without moving the header"
tags: [cards, pin, css]
author: agent
source: session:claude:f570a5eb-07e0-40d9-a5a2-654a1c60c5f6
---

The owner wants the pinned-chat mark as a tab in the card's top-right corner. An inline pin before the age was rejected because it moved the age, and the original tab that stuck far out above the edge looked wrong. The tab is now a small squircle (all corners equally round) that sticks out only slightly past the top and right edges, to the right of the creature, so the state plate, age and creature keep their places. The creature and its status dot draw over the tab where they meet. Resized cards clip overflow, so there the tab stays inside the corner. `ChatPin.browser.test.ts` guards the geometry.
