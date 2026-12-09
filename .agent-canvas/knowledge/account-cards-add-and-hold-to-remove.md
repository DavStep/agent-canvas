---
title: "Account adds through one Add menu and removes by holding"
tags: [settings, accounts, api-keys, orchestrators]
author: agent
source: session:b778038e-69ff-4da4-8ea7-aad7f90bb51d
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

Settings → Account is the one place to connect and remove logins and keys. Subscriptions are wide cards; a saved API key is a narrower card (max 248 px) with a key badge on its portrait and an "API key" chip, so the two read apart. The Add button in the section head opens a menu with Claude or Codex subscription and Anthropic or OpenAI API key. A subscription opens the provider's own sign-in in Terminal through a self-deleting `.command` script (the app never sees credentials). A named profile gets its own folder under app data `profiles/` and a plain adapter, which is how the rest of the app finds profiles. Removing is a press and hold (`HOLD_MS` in `web/src/profile/AccountCards.tsx`): the red fill runs left to right and drains if released early. It also runs with Reduce Motion, because it shows how long is left. Signing out a named profile that the app made also removes its adapter.

Orchestrator pickers follow: `projectChoices` drops a connection whose key was deleted or whose login was signed out, along with its saved conversations, until it is connected again. A login that only failed to read stays, with its reason. Named profiles are not orchestrator backends yet. Engines are keyed by provider, so that needs a per-profile engine.
