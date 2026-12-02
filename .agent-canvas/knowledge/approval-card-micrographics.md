---
title: "The chat approval card is built from the micrographics primitives"
tags: [chat, approval, micrographics, motion, design]
author: agent
source: none
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The chat's "Allow this command?" card (`web/src/chat/ApprovalCard.tsx`, `.t-ask` in `web/src/chat/chat.css`) is one component for every provider and kind of approval. Its look: a dashed amber edge all the way round, the `alert` pictogram (`DotGlyph`) with a "Waiting for you" micro-label, the tool named at the far end, a `HatchRule` at the zone header's height, key plates, and the "Always allow" scope as a mono caption under a dotted rule. Allow stays the amber button: amber is the needs-you colour. A pending question takes the same edge and dotted rule through CSS only.

Gotchas:

- Do not put `MatrixGlyph state="needs"` in the card: that plate loops (`mx-call`). `DotGlyph` arrives once (`mx-on`) and holds, which is what a chat item must do.
- `.mlabel` sets its own muted colour and `micro.css` loads after `chat.css`, so a colour override needs a more specific selector (`.t-ask-head .t-ask-state`), not a bare class.
- `.t-ask-keys` is shared with the interruption banner and `.t-ask-note` with the question card. Scope new rules (`.t-ask-keys.mlabel`, `.t-ask .t-ask-note`) so those do not change by accident.
- The e2e specs find the card by `.t-ask`, `.t-ask-command`, `.t-asked.is-allowed` and the button named exactly "Allow". Keep them.
- With more contrast or forced colours the dashed edge and dotted rules become solid (the media queries beside `.t-question` in `chat.css`).
