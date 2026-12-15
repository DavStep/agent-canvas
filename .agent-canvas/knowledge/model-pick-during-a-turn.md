---
title: "The composer's model and thinking chip works while a turn runs"
tags: [composer, models, engines]
author: agent
source: session:886fd42b-d0e5-4a03-84a2-180ff7e78719
created: 2026-12-10
updated: 2026-12-14
pinned: false
---

The owner wants to switch model and thinking (for example to Opus High) without waiting for a turn to end, so the composer keeps both pickers available during a running turn. Claude Code's ACP adapter applies a model or thinking change at once (`session/set_config_option`; the adapter sets effort through `applyFlagSettings`). The Claude and Codex engines record the pick and start the next turn with it: Claude restarts an idle process with both flags on the next send, Codex sends model and effort with the next `turn/start`. A clock replaces the arrow on each pending picker. Keep the timing text in the menu, tooltip and accessible description so it cannot crowd out the selected value.
