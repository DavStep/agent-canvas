---
title: "Keep the corner globe shadow compact and translucent"
tags: [canvas, globe, css]
author: agent
source: none
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

The shadow behind the corner globe and its rings comes from `.agent-btn::before` in `web/src/agent/agent.css`. Keep its feathered backdrop compact and translucent so nearby session cards remain readable. The state glow is on `.agent-orb::before` and uses its own styling.
