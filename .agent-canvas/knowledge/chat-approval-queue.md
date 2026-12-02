---
title: "Present concurrent chat approvals one at a time"
tags: [chat, approvals, regression]
author: agent
source: brief:k3382ae00
---

Use the oldest pending request for the chat’s actionable card. Keep each command, permission scope and response callback tied to its request ID. Advance from the provider’s status update so a failed answer can be retried and an expired request drops out of the queue. Settled decisions stay in transcript order.
