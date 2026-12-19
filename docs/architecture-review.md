# Agent Canvas architecture and technical debt review

Reviewed 2026-12-14 against `128df80` (0.4.12). The fixes below are local changes on top of that baseline.

**The main reliability findings now have fixes and regression coverage.** Stop follows a delayed workflow launch, an evidence write no longer blocks board updates, and board undo has one owner. Changes to provider instructions and tool availability deserve a separate check whenever a provider is upgraded. See [the harness review](harness.md).

The recurring problem is that two parts of the app decide the same question using different inputs. The launch form knew the effective default model pair. Chat knew only the stored preference. The queue knew which sessions a workflow waited for. The workflow runner separately decided which reviews were required. In each case the two answers agreed on the common path and diverged during a transition.

## Map of the application

```mermaid
flowchart TD
  UI["React board, chat and settings"] -->|requests| P["Preload and typed IPC"]
  P --> M["Electron main"]
  M -->|options and preferences| C["Model policy and session settings"]
  M -->|owner and agent requests| D["SafetyDesk"]
  J["Schedules and workflows"] --> Q["RunStore and RunScheduler"]
  Q -->|worker launch| M
  D --> E["Claude, Codex and ACP engines"]
  E -->|chat updates| H["ChatHub"]
  E -->|live state| S["Store and session adapters"]
  F["Provider files and history"] --> S
  S -->|board snapshots| M
  H --> P
  M -->|pushes| P
  P -->|snapshots and deltas| UI
```

This is the ordinary worker path. Coordinators have separate routing and permission rules. A scheduled canvas-agent message can start directly. The server modules generally run inside Electron main, so repeated queue updates or blocked reads can affect the whole window.

| Area | Owns | Where to start a change |
| --- | --- | --- |
| React renderer | Local drafts, selections, focus and the visible board | [App](../web/src/App.tsx), [chat](../web/src/chat/ChatScreen.tsx), [New session](../web/src/newSession/NewSessionDialog.tsx) |
| Shared domain code | Wire types, pure policy, menu choices and state transitions | [Bridge](../shared/bridge.ts), [model policy](../shared/modelPolicy.ts), [safety](../shared/safety.ts), [runs](../shared/runs.ts) |
| Electron | Window lifecycle, trusted IPC, engine wiring and native services | [Main](../electron/main.ts), [preload](../electron/preload.cts), [validation](../electron/ipc.ts) |
| Provider integrations | Model discovery, starting and resuming chats, streaming and provider-specific approvals | [Engine interface](../server/engines/engine.ts), [model discovery](../electron/modelOptions.ts), [safety desk](../server/safety/desk.ts) |
| Board and history | Reconcile provider files with live state, project cards, retain only needed history | [Source](../server/main.ts), [Store](../server/store.ts), [ChatHub](../electron/chats.ts), [memory checks](memory-performance.md) |
| Orchestration | Project membership, task dependencies, review holds, dispatch and restart | [Project tools](../server/agent/project.ts), [runner](../server/workflows/runner.ts), [clock](../server/schedule/clock.ts), [scheduler](../server/runs/scheduler.ts) |
| Build and delivery | Bundle the renderer and main process, decide when an update is safe | [Build](../scripts/build-electron.ts), [update detection](../electron/appUpdate.ts), [install checks](../scripts/install-source.ts), [release procedure](releases.md) |

### Scope and evidence

The inventory covered 2,253 tracked files. Counts below use physical lines including comments and blanks for tracked TS, TSX, CTS, MJS, Swift and Objective-C files. The source column excludes `.test.` files, e2e and generated Codex protocol code. It includes small fixtures and helpers in source directories. CSS is counted separately.

| Directory | Source files | Source lines | Test lines |
| --- | ---: | ---: | ---: |
| web | 330 | 40,192 | 17,266 |
| server | 155 | 29,192 | 20,349 |
| electron | 69 | 12,169 | 5,119 |
| shared | 74 | 8,489 | 2,391 |
| scripts | 18 | 1,254 | 311 |
| e2e | — | — | 10,514 |

The renderer also contains 6,086 CSS lines. The generated protocol contributes 798 files and 8,909 lines. Excluding it keeps the size of the Codex integration in perspective.

We scanned imports and repeated ten-line blocks, traced requests across layers, and exercised selected transitions in Node, jsdom, Vitest and a separate Electron demo. The counts measure size only. Voice, design editing, browser tooling, previews, usage reporting and release packaging received inventory and dependency review. No live provider, production release, long-running GPU benchmark or line-by-line audit of every file was performed.

## What changed in this pass

### One model choice across surfaces

Reproduce the original divergence with the starter Claude pairs, add Sonnet 5.5 Low and leave the saved default empty. Switch from Sonnet Low to Fable 5.2. Low is unavailable. New session chose High from the effective default pair, while chat chose Medium from the first Fable row. Both choices were valid, so checking only that the requested pair was allowed missed the error.

Both surfaces now use [the same model projection](../shared/modelPolicy.ts) and [effort selection](../shared/settings.ts). Keep the current effort when supported. Otherwise use the effective default effort when offered, then the first enabled effort for that model. A login's available pairs still come from its own catalog. The [composer test](../web/src/chat/Composer.dom.test.ts) compares the actual submitted pair with the [launch form](../web/src/newSession/form.ts) and pins the expected value.

| Transition | Rule enforced now | Regression evidence |
| --- | --- | --- |
| Pick a model while a turn runs | Keep the draft and block Send, Enter and another pick until the request settles. Show “next turn” only after acceptance. | [Composer DOM tests](../web/src/chat/Composer.dom.test.ts) cover acceptance and refusal |
| Paste an image with text already entered | Start and Enter share one readiness check that waits for pending image reads. | [Delayed FileReader test](../web/src/newSession/NewSessionDialog.test.ts) |
| Launch and immediately change settings | Publish native session identity and initial choices together before the first save resolves. | [Session persistence tests](../server/sessionsFile.test.ts) |
| Reopen an old Strict chat | Keep Strict records beyond the 1,000 recent entries. Full access receives no extension. | [Eviction and reload test](../server/sessionsFile.test.ts) |
| A transcript still names the previous model | An observed effort wins. Fill a missing effort only for an exact saved model match on a native provider. | [Card and login tests](../electron/modelOptions.test.ts) |

[PermissionsPicker](../web/src/safety/PermissionsPicker.tsx) was already shared. Keep the distinction between requested, confirmed and next-turn permissions. The [safety rules](safety.md) include real provider differences that a single display label cannot express. An agent cannot raise a level.

### Queue, schedules and IPC

| Before | Correction | Evidence |
| --- | --- | --- |
| Long workflow reasons were compared in full and stored at 300 characters. Four long parallel titles could keep waking the runner with unchanged state. | Normalize before both comparison and storage. A status change still publishes. | [Hold tests](../server/runs/hold.test.ts) |
| Skipping Fix could let Review run while Reproduce still needed owner approval. A removed first step lost its external wait on retry. | Resolve ancestors through skipped steps for holds and queue links. Persist external prerequisites and retain original prompt edges. | [Runner tests](../server/workflows/runner.test.ts) cover both skip orders, approval and relaunch |
| An automatic schedule still dispatched when saving its next occurrence failed. | Record a failed attempt and send nothing. A failed one-off may need manual rerun. | [Clock tests](../server/schedule/clock.test.ts) |
| Planned workers were filtered by folder name, live ones by checkout. A different project named `a` appeared while a linked worktree named `feature` disappeared. | Resolve planned and live paths together against the same checkout roots. | [Project tests](../server/agent/project.test.ts) |
| Six subscriptions could deliver an initial value after unsubscribe. The 90-method bridge had a separate method list and a runtime “not yet” fallback. | Share subscription ordering and cleanup. Derive required requests from the bridge and type-check the handler map, including four initial reads. | [IPC tests](../electron/ipc.test.ts) and typecheck |

**Migration limits.** Already discarded Strict records cannot be inferred from a default provider mode. Strict entries can now grow beyond the recency limit. Plan a durable restriction index with cleanup tied to confirmed session deletion. Older workflow files lack the new external prerequisite field. A surviving queue record can supply links on skip, but missing historical links cannot be reconstructed from a removed record.

## Follow-up on the remaining findings

### Reliability and user control

| Reproduction | Change and regression coverage |
| --- | --- |
| Stop a workflow while the provider is still allocating a session. | [Runner](../server/workflows/runner.ts) and [scheduler](../server/runs/scheduler.ts) recheck before dispatch and reconcile a late launch against the stopped attempt. [Electron](../electron/workflows.test.ts) verifies turn identity before interrupting. A missing submission marker or client ID can prevent a safe interrupt. |
| Reject one Claude worker evidence save, then change a Codex card. | [Worker evidence](../server/adapter/claudeWorkers.ts) stays dirty, with retries on later polls backed off from one to 60 seconds. [Store tests](../server/store.test.ts) check unrelated updates can continue. This differs from scheduling, where a successful write is a dispatch prerequisite. |
| Delete a picture, then a note, then press ⌘Z. | [One board history](../web/src/board/useBoardUndo.ts) covers notes, images, threads and layout. Keep up to 20 entries, each eligible for 30 seconds. Consume the latest eligible entry once before calling the inverse. [Renderer tests](../web/src/chatPanel.test.ts) cover ordering, focus and expiry. |
| Send a draft, type a second draft, close before or after acknowledgement. | [Draft retention](../web/src/chat/composerDraft.ts) uses the same release logic in both orders. Keep up to 20 closed, settled drafts and 42 MiB of image URL characters. Pending sends and active editors are excluded. Drafts are in memory and subject to eviction. [Tests](../web/src/chat/composerDraft.test.ts) include both orders. |
| Schedule a workflow for a provider limit reset it can never observe. | [Target validation](../shared/schedule/types.ts) rejects workflow and ACP reset targets. Existing unsupported schedules are paused and need a time-based trigger and explicit resume. [Clock tests](../server/schedule/clock.test.ts) cover two providers and reset timing. |

### Consistency across entry points

- [Session commands](../electron/sessionCommands.ts) move launch, restore and settings out of main. A [keyed queue](../server/serialByKey.ts) orders mutations on the same chat. Other chats can proceed. [Tests](../electron/sessionCommands.test.ts) exercise delayed settings and sends. [ChatHub](../electron/chats.ts) also tracks internal holds separately from page subscriptions. Native engines now keep the running turn’s original model and effort in [chat state](../shared/chat.ts). The “next turn” hint survives a panel remount, reflects each changed value and clears on idle.
- [Explorer](../web/src/explorer/Explorer.tsx) invalidates collapsed directory listings on reload and ignores old completions. [Browser navigation](../server/browser/driver.test.ts) waits for the previous rejected redirect to finish navigating to a blank page before another approved open.
- [Provider limits](../shared/interruption.ts) use a shared reset calculation. The clock avoids fast wakeups on overdue held entries. [Concurrency caps](links.md) use the primary checkout across worktrees. Unambiguous legacy labels migrate. Ambiguous ones remain a shared fallback.
- [Build inputs](../shared/buildInputs.ts) are common to update detection, nightly checks, installation and packaging. A committed-tree stamp answers whether main has changed. A [working-copy fingerprint](../scripts/build-fingerprint.ts) detects another edit to the same dirty file while packaging or waiting. [Tests](../electron/appUpdate.test.ts) include test-only changes and copied demo media.
- [Provider review](harness.md) covers the risk of overriding configured instructions, different coordinator capabilities, ordinary ACP rules and failed provider starts. [Asset search](../server/agent/projectAssets.test.ts) shares only approved, matching Git paths with a requesting project. For work requiring judgment, [project requests](project-requests.md) route an approved question or task through Canvas and post a correlated result in the original chat.

### Code ownership and load time

The renderer and server now consume common [chat updates](../shared/chatLog.ts) and [layout operations](../shared/layoutOps.ts). [Planet math](../shared/planet.ts) drives the renderer and Dock icon. The [child environment](../server/childEnv.ts) belongs to server. A [build-based test](../shared/boundaries.test.ts) checks direct runtime imports across these layers. The two image protocols still resolve membership and ownership independently, then use [one response and conversion implementation](../electron/imageDelivery.ts) and the same [chat attachment types](../shared/attachments.ts). The [project-specific release parser](../server/agent/wizardRelease.ts) is separate from the general [activity observer](../server/agent/scriptWorkflows.ts).

[Mind board editing](../web/src/mindBoards/loadEditor.ts) loads on demand. Matched production builds immediately around the split reduced the entry from 1,978.06 to 1,939.34 kB minified and from 598.98 to 587.35 kB gzip. Across 20 alternating fresh Node processes per variant, median import to first card went from 126.84 to 123.90 ms. The ranges overlapped. First editor open went from 3.75 to 5.80 ms. These are jsdom insertion times on a mocked two-session board with a hidden mind board. They establish a smaller initial download with extra work on first open. Electron startup and paint performance remain unmeasured.

## Residual risks and next checks

1. Keep provider upgrades behind role-specific smoke tests. Check a worker and a coordinator with a disposable account, including a resumed thread. Confirm the actual tool list and received instructions. The ACP metadata gap and the consequences of permanent provider approvals are documented in [the harness review](harness.md).
2. Keep the migration limits above visible. Tie long-lived Strict records to confirmed deletion before imposing a new storage cap. Surface ambiguous legacy concurrency caps to the owner before removing that fallback.
3. The renderer still emits a large chunk warning. Measure actual first paint and editor interaction on the same machine before further splitting. Main and App still assemble many domains. When changing a domain, keep the actor and IPC trust checks at the boundary and test its commands independently.

## Verification record

- `npm run typecheck`, `npm run build`, `git diff --check` and `zsh -n scripts/update-app.sh` passed. The final renderer entry was 1,939.38 kB minified and 587.38 kB gzip. Vite still reported its large chunk warning.
- `npm test -- --maxWorkers=6` passed 3,201 tests across 333 files. The suite logged process lookup timeouts and recovery of intentionally damaged settings fixtures. The redirect regression also passed repeated local runs.
- Eleven selected development Electron and Chromium cases passed together. These covered the board, model retention, permissions, panel sizing, notes, attachments, schedules, threads, workflow progression, Arrange and Tidy. After the final native turn-state change, the board, model, note and permission cases passed again. The remaining e2e suite was outside this run.
- The default demo now explicitly checks nine visible cards and the two older sessions in their folded rows. Cases that require eleven visible sessions set the demo's idle-fold preference to Never. The large demo drew 40 cards. No live provider, installed app, release or production profile was exercised.
