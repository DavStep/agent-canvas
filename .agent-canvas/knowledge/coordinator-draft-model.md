---
title: "Carry the draft model into the coordinator’s first turn"
tags: [canvas-agent, models]
author: agent
source: none
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

The shared chat composer can show the model menu from Settings even when its caller passes an empty model list. A new coordinator thread needs draft selection state and must pass the displayed model and thinking level through the start request. Exercise the picker before the first message with model policy enabled. The ordinary demo omits that menu.
