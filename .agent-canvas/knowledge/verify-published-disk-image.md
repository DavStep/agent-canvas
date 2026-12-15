---
title: "Verify the installer separately from the source update"
tags: [release, dmg, verification]
author: agent
source: brief:k56a707d8
---

Use `AC_PUBLIC_DMG=1 npm run package` for the public disk image. The ordinary build embeds a local checkout path for the in-place updater. Leave the flag unset when installing locally. Check the display version, build number and packaged main, preload and renderer together before upload. Download the public asset anonymously and compare its SHA-256 with the local image before handing off installation. Keep the release tag and main on the same revision by preparing the versioned README download link before tagging.
