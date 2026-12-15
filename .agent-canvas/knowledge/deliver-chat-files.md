---
title: "Deliver files with an absolute Markdown link in a completed reply"
tags: [chat, downloads, artifacts]
author: agent
source: brief:k0521c542
---

Write the file under the session’s own artifacts directory, then use `[Download report](</absolute/path/report.zip>)` with the real expanded path. The Download label also works for source files and unusual extensions. The link points to the original, so give each delivery a distinct name and remember that inbox folders expire after 14 days.

The main process checks the exact link against the open assistant message on each request. Keep the trusted click in the preload and the destination and file bytes in main. The ChatFile browser regression exercises the actual chat and save handler with a controlled destination.
