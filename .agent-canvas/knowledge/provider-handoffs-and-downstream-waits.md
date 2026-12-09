---
title: "A provider handoff has to account for downstream waits"
tags: [providers, workflows, recovery]
author: agent
source: brief:kff968817
---

When designing quota recovery, distinguish the transcript supplied to a replacement, the provider session that can answer a pending approval, and the card whose completion releases downstream runs. At the reviewed revision the run store rewrites a planned ID when that plan starts, while retrying a started workflow step uses the original session ID. Creating a replacement card and sending it a brief alone leaves existing waits pointing at the interrupted card. Test a late original completion and a restart during transfer before treating a replacement as the owner of a workflow step.
