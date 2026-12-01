---
title: "The chat's closing divider and the session card must give the same word for a turn"
tags: [chat, cards, attention, outcome]
author: agent
source: session:3a1bf376-dc81-47b8-a480-9ba33d942eb3
created: 2026-12-01
updated: 2026-12-01
pinned: false
---

The card's word for a finished turn comes from `replyReason` in `shared/attention.ts`. The chat's closing divider comes from `turnEnding` in `web/src/chat/Thread.tsx`. Both go through `finishedReason`, so feed them the same facts. Before v0.1.3 the divider passed `asks: false`, and the owner saw "Asks you" on a card while its chat said "Done". Now both use `asksOwner(answer)`, drop a delegated turn's own outcome, and share a tone and icon (`dividerLook` against `finishedTone` and `finishedIcon` in `Card.tsx`). When you add a word or change the order, change both and add a case to `web/src/chat/turnEnding.test.ts`.

Gotcha for tests: an answer with no tool steps that ends in a question is often inferred as `planned` by the `PLANS` regex in `shared/outcome.ts`, which gives "Plan ready", not "Asks you". To test "Asks you", put an edit and a passing check before the answer, as a real turn has.
