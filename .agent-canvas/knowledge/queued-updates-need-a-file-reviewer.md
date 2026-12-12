---
title: "A queued app update waits for clean inputs and idle app sessions"
tags: [updates, ownership, workers]
author: agent
source: brief:run-44fd0589
---

Queuing an app update watches Git and active sessions. It assigns no one to resolve a dirty build input. Attribute an edit using its checkout path. A matching basename or a session working elsewhere in the project does not establish ownership. Keep the review assignment in the durable worker queue so reopening the dialog, retrying a failed start or relaunching the app can find the same review.
