---
title: "Keep zone headers and section dividers aligned"
tags: [board, zones, typography]
author: agent
source: session:01a22bbf-9630-73f0-a051-571741562c0a
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The owner wants room between the project controls, the header hatch and the cards. Use a single neutral eight-pixel hatch under the header, with twelve pixels of space above and below. Internal section hatches are four pixels tall. Priority is implicit in the first row of cards: omit its heading and reserved space. The zone header takes drops to pin chats when the priority group is present. Later group rules extend to the same right inset as the header, even when only one column has cards. Keep the barcode that identifies a card in its footer.

When changing the header or its spacing, check the actual first-row offset against ZONE_CONTENT_TOP. Notes and images use that offset to stay in place when a zone is removed. Check the controls at minimum zone width as well as at a reduced board zoom.
