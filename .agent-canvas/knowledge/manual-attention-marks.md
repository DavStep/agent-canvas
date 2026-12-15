---
title: "Manual attention marks survive reading and replying"
tags: [attention, sidebar, chats]
author: agent
source: session:01a278a7-f027-7253-83dd-c52743349688
---

Keep manual bookmarks in the conversation preferences as `attentionMarks`. Only the owner's menu action clears one. Transfer a planned chat's mark to its live ID in `adoptStartedPlans`. The sidebar filters the current zone by these IDs. Automatic Needs you counts, prompts and notifications still come from session state in `shared/attention.ts`, and only pins affect priority.
