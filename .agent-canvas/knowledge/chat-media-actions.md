---
title: "Keep chat media actionable at full resolution"
tags: [chat, images, video, clipboard]
author: agent
source: session:01a22c54-5559-7c92-bb12-efd02863ba79
created: 2026-11-30
updated: 2026-11-30
pinned: false
---

The owner expects to right-click media in a conversation to copy or save it. Mark the displayed image or video with `data-chat-media` so the native menu works on thumbnails and in the full-size viewer. Keep annotation overlays transparent to pointer hits and let the image handle region selection. Saving uses the original media bytes so animation and video tracks survive.
