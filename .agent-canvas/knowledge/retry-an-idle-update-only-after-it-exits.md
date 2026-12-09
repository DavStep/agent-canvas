---
title: "Retry an idle update only after it exits"
tags: [install, verification, sessions]
author: agent
source: session:01a23777-b288-75f0-97ba-01ffa9b7c894
---

A deferred verifier can retry a recoverable idle-wait timeout once through the normal updater. Wait for the first updater to exit, confirm no competing install, and recheck the installed baseline and exact canonical main revision before starting. Let the installer guards run again. Report a cancellation or a checkout change without automatically starting another update.
