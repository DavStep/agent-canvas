---
title: "Use infrastructure chips for bounded operational workers"
tags: [orchestrator, workflow, board, infrastructure]
author: agent
created: 2026-12-01
updated: 2026-12-02
pinned: false
---

Use `kind: infra` on a worker dedicated to a build, verification, merge, push, release or install. An implementation worker that also runs tests keeps `kind: task`. Use `after` for prerequisites and `step` for its board-plan step. Scheduling sets the time to queue the worker. The board and the plan read the chat's reported result from the same helper. An install target in a title is only a request.

The owner can switch a chat between a chip and a full card from its menu, or restore automatic presentation. The override follows the planned ID into the live chat. Owner requests and review expand on the board.

Compact infrastructure chats use a 172 × 44 board-pixel pill. The regular glass border image has its corner shape baked in, so use the chip’s rounded CSS border at rest as well as on hover and selection. Workflow steps offering owner actions expand to a full card so those controls stay visible.
