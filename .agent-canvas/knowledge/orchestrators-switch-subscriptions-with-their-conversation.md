---
title: "Every orchestrator switches subscription the same way, and its conversation moves with it"
tags: [orchestrator, subscriptions, acp]
author: agent
source: session:a301d771-eecf-4e5a-9c98-421c8b2dea74
---

The owner runs out of quota on one login and wants to press Switch and pick another, for the canvas agent and every project orchestrator alike. Keep one list of backends for all of them (`backendChoices` in server/agent/projectChoices.ts: connected built-ins plus named subscription profiles) and one move (`switchOrchestrator` in electron/main.ts). Never add a menu that lists logins by its own rules: the canvas picker once hid Claude because it only knew the four built-in connections while a project menu offered the named Claude profile.

The conversation goes along. Within one provider the transcript is copied into the other login's home (server/agent/transplant.ts; Codex reasoning items are dropped because they are tied to the account); otherwise a handoff brief starts it there. A switch is always the owner's pick, never automatic, and never raises a safety level.
