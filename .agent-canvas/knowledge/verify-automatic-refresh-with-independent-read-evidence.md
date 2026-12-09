---
title: "Verify subscription refresh separately from changes in quota"
tags: [subscriptions, release, verification]
author: agent
source: brief:k019b653c
---

In the release renderer, use controlled provider responses to verify that the three rings refresh with Settings closed and that a slow profile leaves the others free to update. On the Mac, a repeated account-reader invocation shows a read attempt. It does not establish that the provider returned a new value or that the ring displayed it. Record the running archive identity and identify which part of the refresh was actually observed.
