---
title: "The composer's chip row never wraps: words give way to icons, then the model ellipsizes"
tags: [composer, chat, layout]
author: agent
source: session:d4228058-8f50-41a3-a1e5-c0896e155de6
created: 2026-12-09
updated: 2026-12-10
pinned: false
---

The owner wants attach, the pickers, the microphone and Send on one line in every chat. The ACP chips show an icon in place of their name (sliders for Agent mode, the level's shield or bolt for Canvas safety) and say the name and value in the tooltip. With Claude Code's adapter there is one Permissions chip (the owner read two "Auto" chips as a duplicate), so only other ACP agents show both. Every Permissions menu, in New session and in the chat, offers only Strict, Auto and Full access (the owner asked for the two to match); the provider's mode follows the level. `.cp-bar` is the `cp-bar` inline-size container: below 390 px those two chips become 30 px round icon buttons like attach, and the model chip then ellipsizes (it keeps at least 5.5em). When checking widths outside the app, give the composer a `mic`: headless Chromium has no dictation button, so the row looks roomier than it is.
