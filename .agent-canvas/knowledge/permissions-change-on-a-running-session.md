---
title: "A permissions pick must reach the running session, or the menu must say when it will"
tags: [safety, permissions, codex, claude]
author: agent
source: none
created: 2026-12-01
updated: 2026-12-14
pinned: false
---

Never show a permissions mode as in force that the session is not running under. Codex takes approval policy and sandbox per turn and cannot change a running turn; Claude Code refuses Bypass in a process not started for it. In both cases the engine sets `modeNext` on the chat state, and the picker shows a clock in place of the arrow. The menu and tooltip explain what applies now and next turn. For Full access the engine allows new requests from the running turn until it ends. A prompt already waiting stays the owner's to answer. See "Changing permissions while a session runs" in `docs/safety.md`.

Check what a provider really does with a mid-turn change against a real process before relying on it: Codex accepts a `turn/start` during a turn and reports the new settings, yet the turn keeps asking. Probe with a throwaway folder and an ephemeral thread, never with the owner's sessions.
