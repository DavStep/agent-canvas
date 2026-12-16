---
title: "Exercise the packaged ACP resolver against a simulated Codex server"
tags: [release, acp, testing]
author: agent
source: session:01a2792f-f745-7cd1-b23d-66a8b3a1e79e
---

For a release check without starting Electron, extract the engine, resolver, chat hub and scheduler from the packaged main bundle and omit the desktop startup code. Resolve the installed adapter with findProgram. Give it an isolated home and provide a simulated app-server through the engine’s Codex resolver, which sets CODEX_PATH when connecting. Verify the direct steer and a queued promotion reach the same turn exactly once. Compare the renderer and adapter code in the public and local builds because the local checkout stamp changes the main bundle.
