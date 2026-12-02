# Board plans

Before an orchestrator (or the canvas agent) hands out multi-step work, it posts a short plan. The
owner sees it as a checklist, a status glyph and a one-line title per step, on the orchestrator's
card and at the foot of the agent's chat. Each step's status follows the chat that carries it, live.

```
Board plans with a live checklist     1 of 5
✓ Analyse Claude's planning           Done
◉ Build set_plan and update_plan      In progress
! Checklist on the card and the chat  Needs approval
○ Merge to main with tests green      Waiting
○ Test-build screenshots              To do
```

## Why

Claude's to-do list (TodoWrite in Claude Code, the task checklist in the Claude apps) reads at a
glance for three reasons: it appears before the work starts, each item is one short line, and an
item's state is a glyph in front of it (empty ring, in progress, check) that changes in place.
Agent canvas already showed a session's own to-dos (the Tasks artifact, captured from TodoWrite),
workflow runs, and `after` links between chats. But an orchestrator's plan across its workers had
no home, and no status read from the workers themselves.

## The rule: status comes from the chat

- A step links to the chat that carries it: a session id, or `plan:<run>` for a chat queued with `after`.
- The step's status is read from that chat (`stepStatus` in `shared/plans.ts`), never taken from the agent:

  | Chat | Step |
  |---|---|
  | queued run `waiting`/`queued` | To do: Waiting or Queued, with the run's reason |
  | queued run `blocked`, or gone from the queue | Blocked |
  | working on this step's prompt | In progress |
  | working, but its latest prompt is older than the link (the step's message waits behind another turn) | To do: Queued |
  | needs you: a permission, a question or a terminal prompt | Needs you |
  | interrupted | Failed: Interrupted, with why |
  | turn finished after the link, outcome Blocked | Blocked |
  | turn finished after the link, the chat posted its own plan for it | that plan's rollup, "2 of 5" |
  | turn finished after the link, handed the work on | the rollup of the chats it went to |
  | turn finished after the link, and its outcome satisfies the step (below) | Done, with the turn's outcome as its detail (`shared/outcome.ts`) |
  | turn finished after the link, outcome short of the step's stage | To do: how far it got, "Released v0.1.9 · install pending" |
  | turn finished after the link, outcome does not show what the step needs | Needs you: Needs check |

- "After the link" means the chat's state changed at or after `linkedAt`, and its latest prompt (when known) is no more than 2 s older than it. A turn that ended before the work was handed over is never read as the step done.
- Only a step no chat carries takes a status from the agent (to do, in progress, done). Skipped also holds for a linked step that was dropped.
- A plan's own status is the most urgent of its steps: needs you, failed, blocked; then done when every step is done or skipped; in progress once any has started.

So a plan agrees with the Outcome header: a step is done only when its chat's turn finished and
its outcome satisfies the step, and the step shows that outcome ("Changed · verified · Merged to main").

### What a step needs

A finished turn is not by itself the step done. `stepNeeds` reads what the step's title asks for:

| Title | Needs | Short of it |
|---|---|---|
| install, reinstall, update-app ("Release and install") | outcome Installed | "Released v0.1.9 · install pending" (To do); no place said: Needs check |
| release, publish, tag (not "release notes") | Released or Installed | "Merged to main · release pending" |
| merge, pushed to main, onto main | Merged to main or further | "Branch x · not merged · merge pending" |
| starts with verify, validate, test, check, run the tests | Changed · verified, or an operation's own passing check | Needs check |
| starts with build, fix, implement, add, update, refactor, … | files changed (not Planned only or Answer only) | Needs check: "Finished turn · Planned only: nothing changed" |
| anything else ("Analyse …", "Report …") | the turn finished | — |

Stages rank branch < main < released < installed. An infra chat's own result (`infraResult` in
`shared/chatKind.ts`, e.g. "Released v0.1.9") is held to the same rule, and so is a chat that handed
the work on: an install step stays open until one of the chats it went to says Installed. Why: a
"Release and install" step showed Done while the owner's Mac still ran the old version, because the
release chat's turn had ended. When a later chat does a step's last part, the agent links the step
to that chat with `update_plan`.

## A finished plan quiets down

When every step is done or skipped the plan settles (`settledAt`: when its last step did). Then
(`planPhase`, `PLAN_FOLD_MS`, `PLAN_HIDE_MS`):

1. For a minute it shows whole, its count reading "Done".
2. It folds to one line, "✓ <title> · done", on the card and in the chat.
3. It leaves the orchestrator's card once the owner has seen it (its chat was open after it
   settled; kept in the page's storage, `web/src/plans/settle.ts`), or after an hour. The card shows
   its last answer again.
4. The chat keeps the folded line, which opens to the whole plan, until the agent posts a new plan or the store drops it (14 days).

A plan with a failed, blocked, waiting or open step never folds by itself. Why: a finished 5 of 5
plan sat on the owner's card until it was cleared by hand, because the chat showed every plan whole
and the card kept finished ones for 12 hours. Each phase change is one timer to the next change, not a ticking clock.

## Tools

Both are `safe` (they change only what the board shows):

- `set_plan { title, steps: [{ title, chat? }] }`: replaces the caller's plan. Steps get ids 1, 2, ….
- `update_plan { title?, steps?: [{ id?, title?, chat?, status? }], clear? }`: link (`chat`, `null` unlinks), rename, add (no `id`), set the status of an unlinked step, or clear. With no changes it reads the plan back.
- `create_chat`, `continue_chat` (orchestrator) and `start_task` (canvas agent) take `step`: the step is linked to the chat the call handed work to, from the moment it was handed. Their answer gets a note on its own line, so the handoff chips still read the chat id from the first line (`shared/delegation.ts`).

The orchestrator's and the canvas agent's prompts ask for a plan first for multi-step requests,
and never to mark a linked step done.

## Where it lives

| Piece | File |
|---|---|
| Types, status derivation, rollup, the text the tools answer with | `shared/plans.ts` |
| The store, one plan per owner chat, `plans.json` in the data folder (14 days) | `server/plans/store.ts` |
| The tools and step linking | `server/plans/tools.ts`, wired in `server/agent/project.ts` and `server/agent/tools.ts` |
| Snapshot (`Snapshot.plans`, a queued step's `plan:<run>` read as the chat it started) and pushes | `electron/main.ts` |
| Checklist, glyphs, the chat's foldable plan | `web/src/plans/PlanChecklist.tsx`, `plans.css` |
| Which plans the board shows (a finished one at most an hour after it settled) | `web/src/plans/boardPlans.ts` |
| A finished plan's phase on the page, and whether its chat was seen | `web/src/plans/settle.ts` |
| The orchestrator card's plan (four steps around the work, the rest counted) | `web/src/components/OrchestratorCard.tsx` |
| Motion: an active step's core breathes; a changed glyph pops once | "board plans" in `web/src/motion.css` |
| Headless check and screenshots of invented data | `web/src/plans/preview.tsx`, `plans.browser.test.ts` (`PLAN_SHOTS=<folder>` saves shots) |

## Cost at rest

Statuses are derived on the page from the snapshot it already receives, so there is no polling and
no extra push. The board recomputes plan views when sessions, runs or plans change, and reads the
clock in 10-minute steps, so a ticking clock does not redraw zones. The only loop is an in-progress
step's glyph core (opacity), which stops off screen, when the reader is stale, and with Reduce Motion.

## Not built (proposed)

- Plans for ordinary worker sessions on their own cards: their TodoWrite list already shows as the Tasks artifact; drawing it on the card is a card-layout change.
- A plan widget in the widget kit (`render_widget` with a bound `plan` block). The kit's `timeline` block is the nearest; the glyphs here could become a kit primitive.
- Dragging steps to reorder, or the owner editing a plan by hand.
