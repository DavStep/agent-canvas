---
title: "Trace the shipped Settings sidebar and the Backends mockup separately"
tags: [settings, design-history, releases]
author: agent
source: brief:k94df480a
---

The six-section Settings sidebar landed from `feat/settings-sidebar` in `8889589` and shipped in legacy v0.2.14. The smoked-glass navigation followed in `4dd661a`. The version sequence restarted at v0.0.0 on the same commit as legacy v0.2.43, so a lower-looking release number can contain both changes.

The production backend controls from `feat/backend-globes` (`fd80bf4`) are under Settings → Agents → Canvas backends. The separate Backends sidebar entry, portraits and CLI/model/safety rows belong to the art-style preview in `mockups/artstyle-full.html`, merged in `6b8dc6a`. Check the installed renderer in `app.asar` when distinguishing a shipped layout from that preview.
