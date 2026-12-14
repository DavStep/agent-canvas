# Reusable workflows

A workflow is a named pipeline of steps, such as implement → test → review → release → install →
verify. Running one for a task puts each step on the canvas as its own session card. The cards are
linked left to right and each one starts by itself once the steps before it are done. The owner
sees the workflow's name and every step's state on the cards and in Settings → Workflows. When a
step fails or is interrupted, the steps after it wait, and the owner gets Retry step, Skip step and
Stop run.

Workflows are data, not code. A template is a markdown file the app parses and validates. Nothing
in it runs except the prompts it gives the agents.

## Where templates live

- **Shipped with the app**: "Fix a bug" and "Investigate and report" (`server/workflows/defaults.ts`)
  appear in every project, marked Shipped.
- **A project's own**, one file per workflow, named `<id>.md`:
  - **For a git repository**, in `<repo>/.agent-canvas/workflows/`, in the main checkout. The
    workflows are versioned with the code and reviewed in git.
  - **For any other folder**, in `~/.agent-canvas/workflows/projects/<hash>/`.
  - A project file whose id matches a shipped workflow replaces it for that project. Settings
    shows it as "Edited copy" and offers "Back to shipped".
  - A file that does not read or fails validation is listed under "Not read", with the reasons.
  - Files are refused when they look like they hold a secret, personal details or a machine-local
    absolute path (the scan from `server/knowledge/scan.ts`), because the repository is public.
- **This repository** keeps "Ship a UI change" at `.agent-canvas/workflows/ship-a-ui-change.md`,
  because it carries this project's own rules. A test keeps that file the same as the copy in
  `defaults.ts`, and the demo seeds it.

Settings → Workflows edits them with a step-list editor. The draft is validated as it is typed, and
Save stays disabled until it is valid. The main process validates it again on save.

## The file format

```markdown
---
name: "Fix a bug"
description: "Reproduce the bug, fix it with a test that proves it, then review the fix."
---

## Reproduce
id: reproduce
provider: claude
effort: medium
safety: auto
after: none
done: "A failing test that shows the bug."

Reproduce this bug: {{task}}

## Fix
id: fix
after: reproduce
done: "The failing test passes and the fix is committed on its own branch."

Fix this bug: {{task}}

{{previous}}

## Review
id: review
after: fix
review: true

Review the fix: {{task}}

{{previous}}
```

**Front matter.** `name` is required (at most 80 characters). `description` is optional (at most 300).

**Steps.** Each `## <title>` line starts a step: at least 1, at most 12. The step's keys follow the
title, one per line, then a blank line, then the prompt. Inside a prompt, use `###` for headings;
a `##` line would start a new step.

| Key | Values | Default |
| --- | --- | --- |
| `id` | lowercase words joined by `-`, unique in the workflow | the title as a slug |
| `provider` | `claude`, `codex`, or an ACP agent as `acp:<id>` | `claude` |
| `model` | the provider's model id | the provider's default |
| `effort` | the provider's thinking level | the provider's default |
| `safety` | `auto` or `strict`. **Turbo is refused.** | `auto` |
| `after` | step ids separated by commas, or `none` | the step above (the first step: `none`) |
| `review` | `true` when the owner must look before the steps after it start | `false` |
| `done` | what counts as done, in one line (at most 600 characters) | none |

- **Side by side.** Steps that wait for the same steps (or `after: none`) run in parallel, up to the
  project's max running.
- **Placeholders** in a prompt:
  - `{{task}}`: the run's task.
  - `{{previous}}`: the answers of the steps it waits for, each headed with that step's title.
  - `{{steps.<id>.answer}}`: one step's answer. That step must come before this one.
  - `{{workflow}}`, `{{folder}}` and `{{step}}`.
  - Any other `{{…}}` is a validation error.
- **The runner's footer.** Under every prompt, the runner adds the step's place in the run, its
  `done` line, and the instruction to end with `Step result: done` or `Step result: failed: <why>`.
- **Refused** in any prompt or `done` line, because AGENTS.md's install rules forbid them:
  `--allow-pending`, `--allow-unmerged` and a force-push.
- **Size limits:**
  - each prompt: at most 20,000 characters;
  - each title: at most 80 characters;
  - each file: at most 128 KB;
  - each project: at most 100 files.

The parser, validator and prompt filling are in `shared/workflows.ts`.

## Running one

- **The owner**: Settings → Workflows → a workflow → task → Run. Tick "Strict for every step" to
  run every step Strict.
- **The canvas agent**: `start_task` with `workflow: "<name or id>"`. The task text is `prompt`.
  `after` makes the whole run wait for other chats. To browse, use `list_workflows` and
  `list_workflow_runs`; both are read-only.
- **The project orchestrator**: `run_workflow` (`workflow`, `task`, optional `folder`, `safety`
  and `after`), plus `list_workflows` and `list_workflow_runs`.
- **A schedule**: `create_schedule` / `schedule_task` with `to: "workflow"` and `workflow: "<name>"`.
  The schedule's prompt becomes the run's task. The workflow must exist in the project when the
  schedule is created.

### How a run works

Running a workflow puts each step on the existing run queue (`server/runs`) as a planned session:

- Each step's `after` points at the queued runs of the steps it waits for, so the board draws
  them as link lines and planned cards (`plan:<run id>`).
- The queue's scheduler starts each step when its upstreams finish. The runner
  (`server/workflows/runner.ts`) does not schedule anything itself.
- **What the runner adds:**
  - the step's prompt, filled when it is sent, through the scheduler's `compose`;
  - a verdict on each finished step, read from its `Step result` line. A turn that finished
    without one counts as done;
  - a **hold** on a step that the queue alone would start (`QueuedRun.hold`, `RunStore.setHold`).
    The queue shows the hold as the card's wait.
- The runner's records are in `~/.agent-canvas/workflow-runs.json`.

### Failure, the owner's look, and the owner's buttons

- **A failed or interrupted step** (`Step result: failed: …`, a stopped turn, a usage limit, a
  start that failed) blocks every step after it. Each blocked step says why: Blocked: "Reproduce"
  failed: two tests still fail. On the card and in Settings, the owner gets:
  - **Retry step** sends the step again, with a note that this is a retry. A step whose start
    failed is restarted; a step taken off the queue is queued again and its downstream steps are
    relinked to it.
  - **Skip step** cancels the step if it has not started. Its downstream steps then wait for what
    it waited for, including pending owner reviews and any external sessions the workflow
    was queued behind. Retrying a removed first step also restores those external dependencies.
  - **Stop run** cancels pending steps and interrupts active ones. If a launch is already in
    flight, the runner checks again when the session appears. It only interrupts the matching
    submission or native client ID. A later, unrelated turn in the same chat stays untouched.
- **A `review: true` step** that finishes shows "waiting for your look". **Continue** releases the
  steps after it. The owner can also Retry it.
- A run that is done or stopped can be cleared from Settings.

### Limits and relaunch

- **Max running.** Steps are ordinary queued sessions, so the project's max running (Settings →
  Canvas) caps how many run at once, including steps that run side by side.
- **Usage limits.** A step whose provider is held by a usage limit waits, showing "Waiting for the
  Claude usage limit to reset (14:05)", and starts once the limit resets. A step stopped by a usage
  limit shows as interrupted, with Retry step.
- **Relaunch.** The queue and the runner's records are on disk:
  - Waiting steps keep waiting.
  - Working steps continue as sessions.
  - A step that was starting when the app quit comes back as failed ("closed while starting"), so
    Retry step can send it again.

### Safety

Each step starts through the safety desk (`server/safety/desk.ts`), as the actor who started the
run, and is capped as follows:

- A template asks for **Strict or Auto** only. Turbo is refused when the template is validated.
- **Agent-started runs.** A run the canvas agent or an orchestrator started goes through the same
  owner-consent gate as `start_task` and `create_chat`. Its steps get **at most Auto**.
- **The safety ceiling.** A run started with `safety: strict` (or "Strict for every step") makes
  every step Strict.
- No step can go above what its template allows and the starter could give. A step never sets a
  provider permission mode of its own.

## Knowledge

Each step's prompt carries the project knowledge that matches the task. When the step's session
starts, its brief is recorded, the same way as for the orchestrator's workers (`docs/knowledge.md`).

## The shipped workflows

**Fix a bug** has three steps:

1. **Reproduce** (Claude, medium): a failing test or exact steps. No change in behaviour yet.
2. **Fix** (Claude, high), on its own branch: the smallest fix for the cause, tests and typecheck,
   commit. No merge.
3. **Review** (Claude, high, **owner's look**): checks that the test fails without the fix, checks
   the rules, and fixes small things.

**Investigate and report** has three steps:

1. **Read the code** and **Read the history** run side by side and change nothing.
2. **Write the report** waits for both. It gives the answer, the evidence and the next steps.
   Nothing is changed.

**Ship a UI change** (this repository) has six steps:

1. **Implement**: apply the agent-canvas-ui skill (and `docs/motion.md` for motion). Work in a
   worktree and branch and record it in the ledger. No side stripes; neutral surfaces.
2. **Tests and typecheck**: `npm test`, `npm run typecheck`, and the relevant e2e specs.
3. **Review** (**owner's look**).
4. **Merge and release**:
   - merge main into the branch and keep both sides;
   - merge to main;
   - follow [the release procedure](releases.md) to advance the version and build number, check privacy, and publish the tag and GitHub Release;
   - mark the ledger done.
5. **Install from main**: `npm run update-app` only, with no `--allow-pending` or
   `--allow-unmerged`. If the update refuses, the step reports failed with what it named.
6. **Verify in the installed app**: screenshots at 1440 × 900 and at 1100 × 700, saved as
   Walkthrough artifacts with a `walkthrough.json`. Use `app_verify` (the `canvas_browser` tools)
   when available. Write back to the knowledge base.

## Code

- `shared/workflows.ts`: types, parser, validator and prompt filling.
- `server/workflows/`:
  - `store.ts` (files);
  - `runner.ts`;
  - `service.ts`;
  - `api.ts` (Settings IPC);
  - `tools.ts` (agent tools);
  - `defaults.ts`.
- `electron/workflows.ts`: wiring.
- `web/src/workflows/`:
  - `StepRow.tsx` (the card row);
  - `WorkflowsSettings.tsx`;
  - `store.ts` (pushed state).
- `e2e/workflows.spec.ts`: a run in the demo. `AGENT_CANVAS_DEMO_TURNS=1` makes the demo's step
  sessions answer. A task containing `[demo fail: <Step title>]` makes that step fail, but not on
  a retry.
