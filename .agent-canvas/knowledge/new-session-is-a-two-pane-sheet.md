---
title: "New session is a two-pane sheet like Settings; its rules live under .ns-sheet"
tags: [new-session, dialogs, css]
author: agent
source: session:2becc11c-4b83-4d36-9618-fe5424fac625
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

The New session dialog mirrors Settings: agents down a smoked-glass sidebar (`.ns-nav`, a radiogroup with one tab stop and arrow keys), and an opaque pane with the folder, the chosen agent's name and context line, and a composer that fills the rest. Its CSS is scoped to `.ns-sheet` in `web/src/overlays.css`. `.ns-draft` still belongs to the project conversation draft (`ProjectRouting.tsx`), so a rule scoped only to `.ns-draft` no longer reaches New session: the Start pill lost its shape that way once.
