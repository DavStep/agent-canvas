# Scheduled messages and routines

A schedule sends a prompt later, once or on a rhythm, in the owner's local time zone: to a chat on
the canvas, to a project's orchestrator, as a new chat in a folder, or to a new conversation with
the canvas agent. Built-in routines are schedules made from a template. Daily process reports are enabled on first use. The owner can pause, reschedule or delete the routine in Settings → Routines. The other built-ins start disabled.

| Piece | File |
|---|---|
| Model, words, cron, checks | `shared/schedule/` (`types.ts`, `words.ts`, `cron.ts`, `parse.ts`) |
| The clock: when runs go, what each did | `server/schedule/clock.ts` |
| Storage (`schedules.json` in the app's data folder) | `server/schedule/store.ts` |
| Routine templates and the nightly release's brief | `server/schedule/routines.ts` |
| The agents' tools | `server/schedule/tools.ts` |
| Electron wiring, the nightly release's checks | `electron/schedules.ts` |
| Badge, picker, Settings → Routines | `web/src/schedule/`, slotted into the card by `web/src/components/CardExtras.tsx` |

## The model

```ts
Schedule {
  id: 'sch-…'; title; prompt; by: 'owner' | 'agent' | 'orchestrator';
  target: { kind: 'session', id } | { kind: 'project', cwd } | { kind: 'agent' } | { kind: 'routine' }
        | { kind: 'new', cwd, provider, agent?, model, effort, mode, title };
  when: { kind: 'once', at } | { kind: 'cron', cron } | { kind: 'limitReset', repeat };
  paused; pausedReason?; nextAt; done; failures; armedAt?; heldSince?; routine?;
  history: ScheduleRun[];   // the last 10, newest first: dueAt, at, late, manual, waitedForLimit?,
                            // outcome (queued | sent | skipped | failed | cancelled), detail, runId?, sessionId?
}
```

Cron is five fields on the owner's wall clock (the Mac's zone at the time it is evaluated, so it
follows the owner when they travel). A wall time a spring-forward skips runs once, just after the
gap; one a fall-back repeats runs once, the first time. Recurring runs are at least 5 minutes apart.

## How a run goes

- **One clock.** A single timer to the next due run (at most a minute away), plus an evaluation on
  every change of the cards, coalesced per microtask. No per-card or per-schedule timer; the badge
  draws its "in 2h" from the board's shared `now`. Nothing scans history on a tick: only each
  schedule's own last ten runs.
- **Through the queue.** A due run is a run in the run queue (`server/runs`, docs/links.md), as the
  same message sent by hand: a busy chat gets it after its turn, a project at its max running holds
  it, and the chat keeps its own model and permission mode. A schedule never raises them. The canvas
  agent target is the one the queue cannot carry; it starts a conversation as the owner's message
  to the agent does.
- **Reset triggers** require a Claude or Codex target. A workflow or ACP target must use Once
  or Repeat. Unsupported saved schedules are paused with a reason. Edit the trigger and resume
  the schedule explicitly. When several limits hold the same provider, the latest known reset
  governs the wait, including limits on the coordinator.
- **Usage limits.** While a limit holds the target's provider (a card cut off by a limit whose reset
  is ahead), a due run waits (`heldSince`, shown "Waiting for the usage limit to reset"), then goes
  once at the reset, however many times it came due meanwhile. Run now does not wait for a limit,
  as a message sent by hand does not, but still goes through the queue.
- **No pile-up.** A run whose last run is still waiting in the queue is skipped, and says so.
- **Missed runs.** The next time is on disk before a run is sent, so a quit never sends it twice.
  If the clock cannot save the next time, it records a failed attempt and sends nothing.
  A run that came due while the app was closed (or the Mac asleep) goes once on the next chance,
  marked late; a recurring one then carries on from now, not once per missed occurrence.
- **Failures.** A run fails when it cannot be queued or sent (its chat gone, the queue's send threw).
  Three failures in a row pause a recurring schedule, with the reason, and post one notification.

## Routines

**Daily process report** (`process-report`) publishes at 09:00 local time in the **Process reports** board zone. **Run now** and the canvas agent’s `publish_process_report` tool use the same operation. It coalesces simultaneous requests and publishes at most once per local date, without starting a chat. A quiet week or an incomplete usage backfill skips publication.

The note compares two consecutive seven-day periods ending yesterday. Existing usage history supplies estimated coordination and worker costs. New local counters track project routing, declared independent checks, duplicate creates, failures, linked-step queue time and elapsed time for completed top-level Canvas requests. The comparison includes sample sizes because the task mix can change. A pre-rollout week of usage is saved when available. Routing and timing begin at rollout.

Daily counters live in the app’s data folder in `process-reports.json` for 35 calendar days. New reports give the actual local coverage, separate seven-day API-equivalent spend from 30-day tokens including cache, and show sample sizes. Targeted status reads, actual steers, free-worker reuse, declared retries, queued or unclassified updates and repeated creates are counted separately. A linked-start breakdown uses observed dependency and ready-wait intervals. Gaps across sleep or relaunch and launch time remain unclassified.

The file also keeps up to 128 routing-rejection receipts within the same 35-day retention. Each records a project label, originating chat, local event time, action, a fixed reason and an optional submission reference. A note shows the latest five receipts in its window. Old counts and an independent daily stop total supply no incident detail. The tool result stays in its originating chat. Prompt text, arbitrary exception messages and checkout paths stay out of routing telemetry. Original report notes expire after 14 days, including after relaunch or while publication is paused. Editing a note’s content or duplicating it keeps a copy. See `server/agent/processReports.ts` and its tests.

- **Resume cut-off chats when the limit resets** (`resume-limit`): for each chat on the canvas a
  usage limit cut off whose limit resets after the routine was switched on, a Continue goes through
  the queue as that chat's own run, so each project's max running decides how many start at once
  and the rest wait their turn. It runs from the clock (also on the first launch after a reset that
  happened while the app was closed) and from the limit-reset watch (`server/limitResets.ts`); a
  chat already continued after its interruption is never continued twice. A chat another app holds
  is left to the owner. Run now continues every chat whose limit has reset.
- **Nightly: release and install if main has unreleased commits** (`nightly-release`, 02:00): only
  in the installed app, from the checkout it was built from. Skipped, with the reason, while any
  session is mid-work (working, or waiting on a permission or a question), when the checkout is not
  main or is a side worktree, when main has no commits touching the app since the last `v*` tag, or
  when `scripts/install-source.ts` refuses (pending ledger entries, unmerged branches, uncommitted
  changes). Otherwise the project orchestrator gets a brief: release the next free patch by
  AGENTS.md's rules, then `npm run update-app` with no flags, never `--allow-pending`,
  `--allow-unmerged` or `--allow-dirty`, stopping on any refusal.
- **Morning: summary of what landed and what needs me** (`morning-summary`, 08:00): a new canvas
  agent conversation asking what finished and was released, what waits on the owner (including
  failed or paused schedules), and what runs today. It only reads.

## The agents' tools

The canvas agent and every project orchestrator have the same four tools (the orchestrator's are
limited to its project: its worker chats, itself, new chats in its checkouts):

| Tool | Parameters | Gate |
|---|---|---|
| `schedule_message` | `prompt`, `when` (a phrase or a cron), `to`: `session` \| `project` \| `new_task` \| `canvas_agent` (orchestrator: no `canvas_agent`), `session?`, `folder?`, `provider?`, `model?`, `effort?`, `mode?`, `title?` | asks, like start_task |
| `list_schedules` | `id?` | read only |
| `update_schedule` | `id`, `when?`, `prompt?`, `title?`, `paused?` | asks |
| `cancel_schedule` | `id` | asks |

`when` reads "in 2 hours", "at 14:30", "tomorrow at 09:00", "monday at 10:00", "2026-12-01 09:00",
"every weekday at 09:00", "every night at 02:00", "every monday at 10:00", "every hour",
"every 30 minutes", a five-field cron, "when the usage limit resets" and "each time the usage limit
resets". Routines are the owner's: the tools list them and refuse to change them.
