---
title: "A new way to start or change a session goes through the safety desk as an agent"
tags: [safety, turbo, sandbox, sessions]
author: agent
source: none
created: 2026-11-29
updated: 2026-11-29
pinned: false
---

Every path that starts a session or changes its mode or safety level goes through `SafetyDesk` (`server/safety/desk.ts`) with an actor. Pass `'owner'` only for a call that came from the page's own bridge (the owner's click); a tool, a workflow, a comment, a queued or scheduled run is `'agent'` (`actorOfRun`). An agent gets at most Auto and may only lower a level, so Turbo is never inherited or raised without the owner. See `docs/safety.md`.

Two gotchas from the tests. `server/engines/acp/engine.test.ts` kills every process running `fixtures/acp/fake-agent.mjs`, so a test that runs beside it needs its own copy of the stub. Sandbox tests use throwaway folders under the temp folder with stand-in secrets; Codex's workspace sandbox can write to the usual temp folders, so its "outside" folder has to sit elsewhere, such as under `/var/tmp`.
