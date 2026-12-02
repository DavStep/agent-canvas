---
title: "The chat approval card is built from the micrographics primitives"
tags: [chat, approval, micrographics, motion, design]
author: agent
source: none
created: 2026-12-02
updated: 2026-12-02
pinned: false
---

The chat's "Allow this command?" card (`web/src/chat/ApprovalCard.tsx`, `.t-ask` in `web/src/chat/chat.css`) is one component for every provider and kind of approval. Its look: a dashed amber edge all the way round, the working plate's circling ring in amber (`MatrixGlyph state="working" tone="needs"`) with a "Waiting for you" micro-label, the tool named at the far end, a `HatchRule` at the zone header's height, key plates, and the "Always allow" scope under a dotted rule immediately above the buttons. Use 12px body text for the explanation and monospace only for the exact command prefix. Keep amber on the waiting state. The owner chose a white label on graphite for “Allow once”, a neutral outline and matrix key for “Always allow”, and “Deny” at the far end of the row. A pending question takes the same edge and dotted rule through CSS only.

Gotchas:

- The owner asked (2026-12-02) for the "waiting for you" mark to move like the working animation, in yellow. So the ring is the working plate with a `tone-needs` class, not a new animation: it keeps the `.mx.is-working` motion, the Quiet rule (`.app.is-stale`) and the reduced-motion still frame. Change the colour through `tone`, never by copying the keyframes. A first version used a still "!" pictogram; the owner preferred the moving ring.
- `.mlabel` sets its own muted colour and `micro.css` loads after `chat.css`, so a colour override needs a more specific selector (`.t-ask-head .t-ask-state`), not a bare class.
- `.t-ask-keys` is shared with the interruption banner and `.t-ask-note` with the question card. Scope new rules (`.t-ask-keys.mlabel`, `.t-ask .t-ask-note`) so those do not change by accident.
- The e2e specs find the card by `.t-ask`, `.t-ask-command`, `.t-asked.is-allowed` and the button named exactly "Allow once". Keep them.
- With more contrast or forced colours the dashed edge and dotted rules become solid (the media queries beside `.t-question` in `chat.css`).
