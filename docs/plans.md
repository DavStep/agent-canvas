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
- A queued chat that starts is followed for good. When its run starts, the plan's step is rewritten to the
  chat it became (`followStartedRuns` in `server/plans/store.ts`, on every run-queue change and once at
  startup), so `plans.json` holds the real id. A step linked to a `plan:<run>` that has already started
  is linked as that chat (`PlanContext.resolve`, the queue's `resolvePlan`). The tools read a plan back
  through the same resolver. Why: a "Performance pass" step linked to `plan:run-…` read "Blocked: its
  queued chat is no longer in the queue" after its run started, finished and left the queue. Only the
  snapshot resolved the id, through a receipt that expires after 2 days. The stored plan and the tools'
  readback kept the queued id.
- The step's status is read from that chat (`stepStatus` in `shared/plans.ts`), never taken from the agent:

  | Chat | Step |
  |---|---|
  | queued run `waiting`/`queued` | To do: Waiting or Queued, with the run's reason |
  | queued run `blocked`, or gone from the queue with no chat it started as | Blocked |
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

- Steps handed to workers carry an assignment or queue ID. Once its marked submission finishes, the result receipt keeps the outcome and check result for that step. A later prompt or Stop in the same chat leaves that evidence intact. A stopped assignment without completion evidence stays open. On startup, older Codex links can recover evidence from the provider's completed turn and matching walkthrough.
- The interruption banner's Continue action keeps the original assignment ID. If the last user turn matches that interrupted submission, the provider gets a fresh attempt marker. Both views read the latest accepted attempt. Old notices and evidence stay with their original markers. A typed message starts ordinary work.
- At startup an older Claude ACP Continue can be recovered from the same native session's marked assignment, interruption line and matching continuation timestamp and ID. A completed attempt also needs the matching final answer and saved outcome. Replaying history never sends a prompt. For a queued plan step with a unique linked prerequisite, the scheduler checks that step's result before accepting an idle card as finished.
- A queued continuation already names its destination chat. Until dispatch, read its own run. At startup, only deliveries loaded from disk enter recovery. An idle history that still ends at the previous turn leaves the new delivery open for its marked answer. A premature Unknown receipt with a matching completed Codex turn is corrected on relaunch, including its existing result notice. The plan keeps its original link.
- For links without a recorded assignment, "after the link" means the chat's state changed at or after `linkedAt`, and its latest prompt (when known) is no more than 2 s older than it. A turn that ended before the work was handed over is never read as the step done.
- Only a step no chat carries takes a status from the agent (to do, in progress, done). Skipped also holds for a linked step that was dropped.
- A plan's own status is the most urgent of its steps: needs you, failed, blocked; then done when every step is done or skipped; in progress once any has started.

So a plan agrees with the Outcome header: a step is done only when its chat's turn finished and
its outcome satisfies the step, and the step shows that outcome ("Changed · verified · Merged to main").

### When verification stays open

A worker result is a notice in the initiating chat. Delivery does not start another turn.
A verification step without a recorded pass warns in that notice. Retry with
`continue_chat` and the same `step` so the plan follows the new marked submission.
A successful test on that assignment counts even when the verifier only answers and
edits nothing. A later acknowledgement or an unrelated assignment supplies no evidence.

Report scripts written by heredoc directly under an explicitly exported temporary
directory alongside the artifact exports leave earlier checks intact. A checkout edit
still requires another check. Startup can correct a downgraded Codex receipt from the
linked completed turn, including after another message. It updates existing notices
in place without sending work again.

A Canvas agent coordination note sent with `send_to_session` and `when: "now"`
can appear as a second user message on a marked Codex turn. Live delivery
and startup recovery keep that assignment only for an unmarked local agent
brief on the same provider turn. Approval still waits for the owner. Only
the matching final answer and that submission's checks supply evidence.
An ordinary prompt, a new assignment or a separate turn ends the match.

A check for a future release uses the verification worker's own evidence. For example,
“Recheck the build for release” asks for a passing check. “Verify and publish the build”
also needs a release. The plan, tool readback and infrastructure badges interpret the saved
brief when read, so this applies to existing receipts without editing the plan. A workflow
with an explicit owner review uses its own Continue action (see [workflows](workflows.md)).

### What a step needs

A finished turn is not by itself the step done. `stepNeeds` reads what the step's title asks for:

| Title | Needs | Short of it |
|---|---|---|
| install, reinstall, update-app ("Release new version and install") | installed: see below | "Released v0.1.10 · install pending" (To do); no place said: Needs check |
| release, publish, tag (not "release notes") | Released or Installed | "Merged to main · release pending" |
| merge, pushed to main, onto main | Merged to main or further | "Branch x · not merged · merge pending" |
| starts with verify, validate, test, check, recheck, run the tests | Changed · verified, or an operation's own passing check | Needs check |
| starts with build, fix, implement, add, update, refactor, … | files changed (not Planned only or Answer only) | Needs check: "Finished turn · Planned only: nothing changed" |
| anything else ("Analyse …", "Report …") | the turn finished | — |

Stages rank branch < main < released < installed. An infra chat's own result (`infraResult` in
`shared/chatKind.ts`, e.g. "Released v0.1.9") is held to the same rule, and so is a chat that handed
the work on: an install step stays open until one of the chats it went to says Installed. Why: a
"Release and install" step showed Done while the owner's Mac still ran the old version, because the
release chat's turn had ended. When a later chat does a step's last part, the agent links the step
to that chat with `update_plan`. An infra chat is also held to what it is called. An install chat
("Install v0.1.10") under a step titled "Ship v0.1.10" needs Installed too.

#### Owner review of a finished result

After personally reviewing a finished **Needs check** result, the owner can choose **Mark as checked**
in the expanded chat plan or under the matching worker reply. The step reads **Checked by you** and
counts toward the plan and its parent. Reopen the folded plan and choose **Undo** to withdraw the
review. Opening a chat alone never accepts anything.

Only an owner click or keyboard activation in the app can save a review. Main validates the current
plan, step, assignment, attempt and finished answer before publishing an atomic save to
`plan-checks.json`. Older links without an assignment use the worker turn, timing and answer
fingerprint. A new result needs its own review. Active work, questions, permissions, failed or
blocked work and missing delivery stages cannot be closed this way.

The board, chat, sidebar and `update_plan` use the same review. Automated evidence stays intact.
The scheduler evaluates dependencies with automated evidence alone. A review cannot launch a worker,
grant access or establish a passing check, merge, release or installation.

#### Installed: which source decides

Installed is the one stage this Mac can check for itself, so the app's own version decides where it is
known. That version is `app.getVersion()` of an installed (packaged, non-demo) build, sent as
`Snapshot.appVersion` and `PlanContext.appVersion`. It is the bundle the running app was launched from.
A staged update changes nothing until it is installed: `update-app` waits for busy sessions and installs
when the app quits, then reopens the new version.

| Chat's outcome | App runs | Step |
|---|---|---|
| Released vX or Installed vX | vX or newer | Done: "Installed vX" |
| Released vX | older | To do: "Released vX · install pending", "This Mac still runs v…" |
| Installed vX | older | To do: "Staged vX · install pending" (the chat installed nothing the app runs yet) |
| Installed (any) | not known (a development build) | Done: the chat's word |
| Released, Merged to main, a branch | not known | To do: "… · install pending" |

The chat's outcome alone is not enough. "Installed vX" is the agent's own claim, and it is also written
when the update is only staged. The app's version alone is not enough either, because a step's release
must say which version it was. So where the version is known it is checked against the outcome's
version (`compareVersions`, by number: 0.1.9 < 0.1.10). Why: the owner's "Release new version and
install" showed ✓ on "Released v0.1.10" while the Mac ran v0.1.9 with v0.1.10 staged. Their v0.1.9
build was older than the rule above; with it, the step reads "Released v0.1.10 · install pending" and
counts as not done in "N of M".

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
| Snapshot (`Snapshot.plans`, a queued step's `plan:<run>` read as the chat it started; `Snapshot.appVersion`), the plans' resolver, and pushes | `electron/main.ts` |
| Rewriting a started queued chat into the plan, for good | `followStartedRuns` in `server/plans/store.ts` |
| Checklist, glyphs, the chat's foldable plan | `web/src/plans/PlanChecklist.tsx`, `plans.css` |
| Which plans the board shows (a finished one at most an hour after it settled) | `web/src/plans/boardPlans.ts` |
| A finished plan's phase on the page, and whether its chat was seen | `web/src/plans/settle.ts` |
| The orchestrator card's plan (four steps around the work, the rest counted) | `web/src/components/OrchestratorCard.tsx` |
| Motion: an active step's core breathes; a changed glyph pops once | "board plans" in `web/src/motion.css` |
| Headless check and screenshots of invented data | `web/src/plans/preview.tsx`, `plans.browser.test.ts` (`PLAN_SHOTS=<folder>` saves shots) |

The project card opens the primary chat in the project registry and looks up the plan by that chat ID.
The chat footer looks up its own ID. On startup, the registry resolves saved checkout paths using the
same Git worktree and symlink lookup as project handoffs. If two paths now identify the same checkout,
the most recently registered primary keeps the card. Earlier conversations retain their own plans
and links. Opening a historical conversation therefore still shows the plan it posted.

## Cost at rest

Statuses are derived on the page from the snapshot it already receives, so there is no polling and
no extra push. The board recomputes plan views when sessions, runs or plans change, and reads the
clock in 10-minute steps, so a ticking clock does not redraw zones. The only loop is an in-progress
step's glyph core (opacity), which stops off screen, when the reader is stale, and with Reduce Motion.

## Not built (proposed)

- Plans for ordinary worker sessions on their own cards: their TodoWrite list already shows as the Tasks artifact; drawing it on the card is a card-layout change.
- A plan widget in the widget kit (`render_widget` with a bound `plan` block). The kit's `timeline` block is the nearest; the glyphs here could become a kit primitive.
- Dragging steps to reorder, or the owner editing a plan by hand.

## Reused chats and queued canvas tasks

A queued `start_task` saves the run and dependency list on the named step before
returning. The step follows the run to its actual orchestrator. When using
`link_sessions`, explicitly link the step with `update_plan` in that same turn,
even when reusing its current chat. Until dispatch the wait takes precedence
over the previous answer. A fresh dispatch or relink discards the old binding.

On startup and after relevant Codex turns finish, the plan reader can recover
older links from successful tool acknowledgements in the posting thread.
For a delegated worker it requires the coordinator operation, sent assignment
and matching provider marker. A reused coordinator's newer plan is a different
operation. For a retired, unmarked queue it needs a unique dispatch, target
and matching brief. Only that completed turn's final answer and checks count.
Ambiguous matches stay unresolved. The recovery path sends no prompts.
An extension installation needs an installed result. Its version is independent
of the version of Agent Canvas running on the Mac.
