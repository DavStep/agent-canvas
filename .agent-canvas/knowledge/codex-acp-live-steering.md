---
title: "Codex ACP steering needs the host-owned idle fallback"
tags: [codex, acp, steering, queue]
author: agent
source: session:01a278a7-f027-7253-83dd-c52743349688
---

Plain Codex logins can steer an open ACP v1 prompt when the adapter advertises top-level `_meta.steering.supported` and supports the idle fallback contract verified in 2.12.1. Use `_session/steering` on that same connection and provider session with `_meta.steering.idleBehavior` set to `promptRequired`. Omitting it can start a new turn. Only `injected` confirms delivery. Keep ambiguous outcomes for owner review.

To verify without paid prompts, give the installed adapter a temporary home and point CODEX_PATH at a fixture app-server. Check that `turn/steer` carries the running turn's ID and that no second prompt is sent after completion.
