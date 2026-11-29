---
title: "Keep the app light when idle: bounded caches, no re-reading on a timer"
tags: [performance, memory, polling, cache]
author: owner
source: seed
created: 2026-11-29
updated: 2026-11-29
pinned: false
---

Long sessions made the app lag three ways: closed chats kept their state, long tool output was copied many times over while a chat opened, and an idle canvas kept the GPU busy. Release what a closed chat holds, bound every cache and buffer, read files on demand or on a filesystem event rather than on a timer, and keep idle cards and offscreen zones from rendering.

Before changing chat lifetimes, history readers, caches, polling or canvas rendering, read `docs/memory-performance.md` and run its checks for the path you changed.
