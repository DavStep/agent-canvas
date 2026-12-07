---
title: "Named Claude logins over ACP take Claude's model pairs"
tags: [acp, accounts, models, new-session]
author: agent
source: session
---

A second Claude login (an ACP agent running `claude-agent-acp` with `CLAUDE_CONFIG_DIR`) runs through the ACP engine, not `ClaudeEngine`. Without help its pickers came from the adapter: every model, no thinking level (sessions silently ran at medium), and the adapter's own Bypass mode beside Full access. `isClaudeAdapter` (`shared/acp.ts`) now routes these agents through the Claude model policy in main (`acpOptions`, `pairsOf`), `AcpEngine.setModelProfile` sets the model and then the adapter's `effort` (thought_level) option, and `bypassPermissions` is filtered from their modes. The adapter's selector names models by alias ("opus"), so the chat shows the pair Agent canvas applied (`Run.profile`). When the two Claude tabs look different again, check this path first.
