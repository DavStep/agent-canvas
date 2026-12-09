---
title: "Demo-canvas e2e tests that count 11 cards fail on main"
tags: [e2e, verification, new-session]
author: agent
source: session:ecc0e77b-fde1-4ba8-913c-74af35519dfc
---

As of main 989cf73, the default demo canvas shows 9 `article.card`s, not 11. Tests that check for 11 first, such as the New session tests in `e2e/app.spec.ts` and `e2e/slots.spec.ts`, fail before they reach the change under test. To check a dialog or card change past this point, set the count to 9 temporarily, run the tests and restore the file. Do not read the failure as a regression. Since the orchestrator became the New session default, e2e and DOM tests that start a Claude or Codex session must first click that provider's radio.
