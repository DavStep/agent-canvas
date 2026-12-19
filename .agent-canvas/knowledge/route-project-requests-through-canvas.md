---
title: "Route project requests through Canvas and return a note to the originating chat"
tags: [orchestrators, mcp, projects]
author: agent
source: none
created: 2026-12-19
updated: 2026-12-19
pinned: false
---

Use find_project_assets for tracked names. For a question or one approved task in another project, use ask_project or request_project_work and end the turn. Canvas routes through the registered orchestrators and delivers a correlated note without steering a busy chat. Keep reply text separately approved and worker transcripts local. Test changes with the isolated MCP fixture in server/agent/projectRelay.test.ts.
