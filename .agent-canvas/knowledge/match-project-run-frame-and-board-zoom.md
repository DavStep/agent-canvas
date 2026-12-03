---
title: "Match both scales when checking the Project Run header"
tags: [project-run, preview, verification]
author: agent
source: brief:k4ec1dd95
---

The percentage in the Run toolbar scales the guest inside its frame. The board camera separately scales the whole card, including its controls. At Phone 66%, the default 390 × 844 viewport gives a 259 px frame inside a 261 px card with the one-pixel shell border. At a board scale of 1.28 the card measures about 334 screen pixels. The earlier 360 px reference included horizontal padding. Keep drag and resize controls in the header so the native guest can fill the page area. Use the live renderer fixture and keep both scales fixed for before and after captures. Check that the guest keeps an interaction after opening and dismissing Run details.
