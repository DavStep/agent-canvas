---
title: "Mute audio on the individual Run guest"
tags: [project-run, audio, electron]
author: agent
source: brief:f2436501-c4ad-42ad-ad8b-b4232f45e638
---

Use the embedded webview’s setAudioMuted method so one control covers both media elements and Web Audio in that game. A Run guest first attaches with a blank invitation. Keep any early mute choice on the RunGuest instance and apply it at dom-ready. Resizing and docking move the same guest, and closing the preview ends the choice. A Chromium fixture can check the toolbar, per-guest calls and game continuity, while native audio output requires an Electron check.
