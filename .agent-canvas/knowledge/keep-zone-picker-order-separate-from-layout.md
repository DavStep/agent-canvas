---
title: "Keep project picker order independent of board geometry"
tags: [zones, picker, persistence]
author: agent
source: brief:cbc0ee37-abf3-4440-8c32-ebfb4bede215
---

The breadcrumb and Sessions sidebar share the same zone picker. Store its manual order by stable zone ID beside the renderer's focus preference. A filtered move refills only visible slots so hidden projects keep their places. Test a long drag in the actual scrolling popover and verify reopening the same browser profile after the process exits.
