---
title: "Project Run can preview a listener without owning its process"
tags: [project-run, ports, preview]
author: agent
source: brief:kb01ad33c
---

Keep process control tied to the terminal handle Canvas created. An existing listener's PID and project directory can identify a preview, but an attachment has no terminal handle. Exercise both the initial port check and a competing bind after launch with ephemeral loopback fixtures.
