---
title: "Named subscription profiles run orchestrators through their ACP adapter"
tags: [orchestrators, accounts, acp]
author: agent
source: session:b778038e-69ff-4da4-8ea7-aad7f90bb51d
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

Engines and the board's session discovery are keyed by provider (one Claude home, one Codex app-server), so a second login cannot get a native engine without reworking the store. A named profile's orchestrator instead runs through the profile's adapter on `AcpEngine`, with `StartOptions.project`: prompt and rules through `orchestratorParams`, the project tools over a Unix-socket MCP server (`server/agent/toolsMcp.ts`), and edits, commands, fetches, client file writes and terminals refused, so it delegates. `projectFor('acp:<id>')` restores the role on reopen. Choices come from the account reader's `adapterRoutes` (`profileBackends` in main), and `ProjectConversation.agent` keeps the adapter. When an ACP orchestrator behaves unlike a native one, compare `orchestratorParams` with `agentExtras` (Claude) and `codexAgentOptions` (Codex) first.
