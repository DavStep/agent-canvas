# Links between sessions

One session can wait for others with a prompt queued. When they finish, the app sends that prompt
by itself. A line on the canvas shows each wait. Typical uses:

- "Install the app after all the feature sessions finish."
- "Resume these 11 cut-off sessions, at most 4 at once."

## The model (shared/runs.ts)

A **run** is one queued prompt, held in `QueuedRun`. It has these parts:

- **target**: what gets the prompt. It is one of:
  - `session`: an existing chat.
  - `new`: a planned session (folder, provider, model, effort, mode, title). It is drawn as a card
    whose id is `plan:<run id>` until it starts.
  - `handoff`: a task for the project orchestrator, which is what `start_task` with `after` makes.
- **after**: the sessions it waits for (planned ones included).
- **mode**: `all` (the default) or `any`.
- **prompt**, plus an optional **handOff**, which appends each upstream's last answer as
  "Upstream result from …".
- **attachments**.
- **by**: who made it (owner, agent or orchestrator).
- **state**: `waiting`, `starting`, `started` or `failed`.

A session has at most one pending run. Linking it again adds upstreams to the same run. A link
that would close a loop is refused; `wouldCycle` checks this, counting only pending runs.

Runs live in `dataHome/runs.json` (server/runs/store.ts), apart from the layout. The file also
holds the per-project **max running** caps under `v1:<canonical primary checkout>`.
Linked worktrees share their primary checkout's cap. Same-name projects have separate keys.
[Capacity lookup](../server/runs/capacity.ts) migrates old folder labels when they identify one
project. Ambiguous labels remain a shared fallback until the owner sets explicit caps.

## When a run starts (server/runs/evaluate.ts, scheduler.ts)

The scheduler re-evaluates every run against the current session states on every source change
and every 2 s. Each upstream ("edge") is in one of these states:

| Edge | When |
|---|---|
| `working` | It is working, or it was just sent its own queued prompt and has not moved yet. |
| `pending` | It waits on something else: its own run, the owner (permission, question), or a planned session not started yet. |
| `done` | It finished its turn normally: idle, or a reply not looked at yet. |
| `interrupted` | Its turn was cut off. The run shows **blocked: A was interrupted** and waits. |

A link to a card that was already finished counts as done only after a short settle window
(`SETTLE_MS`). This keeps a link made between two quick turns from firing at once.

Once its upstreams are done (all of them, or any one), a run is **queued**. It is sent when:

- its target is free (not working, and not waiting on the owner's permission, question or
  terminal), and
- the project is under its max running cap. Runs are sent oldest first. A session just sent a
  prompt counts as running for `START_GRACE_MS`.

An interrupted target does take its queued prompt: queuing "Continue" is how cut-off sessions
are resumed.

Sending goes through the normal paths in electron/main.ts:

- `sendToChat` for a session, with its own model and permission mode;
- `start` for a planned session;
- `delegateTask` for a handoff.

The run is marked `starting` on disk **before** the send. If the app closes mid-send, the run
comes back as `failed` ("closed while starting"), so a relaunch never sends twice. A failed run
offers **Try again** in the card menu. A target that is busy elsewhere throws `NotYet`, and the
scheduler tries again 10 s later. A started run retires once its session is idle again.

## On the canvas (web/src/links/)

- **Placement**. Existing and new zones group chats into **Priority** and **Recent conversations** by default. A decision, working chat or pin brings its local dependency family into Priority. Keep a family together on one row when it fits. Idle chats fold after eight hours by default. The counted older row expands in place and remembers the choice per zone. A different fold interval follows Settings; Never starts the row expanded. Prerequisites appear before their dependents. Links to hidden chats end at the older row and return to the individual cards on expansion. Priority cards sit directly below the zone header. When the priority group is present, drop a chat on the zone header to pin it. Drop it on the Recent conversations heading to unpin it. Choose **Use manual card positions** or drop a card at a specific board position to use the saved manual layout. In manual mode, **Tidy cards** groups linked sessions and supports undo.
- **Lines** (`Connectors.tsx`) are an SVG on the board. They pan and zoom with it and are redrawn
  every frame while anything moves (card glides, zone moves, entrances). They follow the gutters around cards and board tiles, with rounded
  corners, a ring at the source and a small chevron at the destination. Links sharing an edge
  of a card have separate ports, ordered by the positions of the other endpoints. Their style
  depends on state:
  - muted dashed while waiting; the dash flows (`link-flow`, motion.css) while the upstream works;
  - muted solid once that upstream is done;
  - green once the run has started;
  - red when blocked.

  Lines never take the pointer, so a line that crosses a card does not get in the way of
  clicking that card. Hovering either linked card shows the line's **×** on its longest segment.
- **Port**: hovering a card shows a small ring on its right edge. Dragging the ring onto another
  card opens **Run after…** with that link filled in. Dropping it on empty canvas opens
  **New session**. **Queue session** links the new card and opens its chat panel. The panel
  shows the wait and switches to the live conversation when the first message starts.
- **Card menu**: right-click a card, or press the menu key or Shift+F10 on it. The menu offers:
  - **Run after…** (or **Edit what it waits for…**);
  - **Try again**, for a failed run;
  - **Remove the wait**.
- **The dialog** (`LinkDialog.tsx`) sets:
  - the sessions it waits for (searchable);
  - all or any, when there is more than one;
  - the prompt;
  - whether to append their answers.
- **A waiting card** has a dashed border and a "Waiting for …" chip with a queue icon; hovering
  the chip shows the queued prompt. A blocked card has a red border and chip.
- **A planned session** is a quiet card in its folder's zone. Clicking an owner-created card opens its waiting chat. Its card menu can edit the wait.

## Agents

The canvas agent (server/agent/linkTools.ts) has these tools:

- `start_task` with `after` (and `afterMode`, `handOff`);
- `link_sessions` (it asks the owner first);
- `unlink_sessions`;
- `set_max_running`, for a folder or zone. To run a batch at most N at once, set the cap and give
  each session `link_sessions` with `after: []`.

`canvas_overview` lists the queue and the caps. `read_session` shows what a session waits for
and which runs wait on it.

The project orchestrator (server/agent/project.ts) works the same way:

- `create_chat` and `continue_chat` take `after`. A planned chat is answered as `plan:<id>`.
- It has its own `set_max_running`.

The worker that implements a change owns its routine checks and evidence. A separate verifier should name the independent review, changed build, integration target or owner request that warrants another chat. A workflow runs when the owner requests that pipeline. Codex project coordinators use the project routing tools, with shell execution, code editing, nested agents and configured MCP servers restricted. `project_chats` returns short excerpts by default and accepts a worker ID for more context.

New project-worker submissions return their result to the originating orchestrator as a local chat notice with a status, final-answer excerpt and worker link. The queue retains the origin across relaunch. A submission marker ties the result to its own turn, and a stable notice ID makes repeated delivery idempotent. An unknown association stays unknown. Project orchestrators continue to accept only project workers as message targets. Sending a message to oneself to relay a result is unnecessary.

Identical project create requests share an in-flight result and a short two-minute replay window. A pending queued assignment also keeps its request key across a restart. A queued brief amendment appends instructions and attachments by default. Explicit replacement requires `queuedBrief: "replace"`. Started plan IDs resolve to their session while the run is retained and through a bounded recent mapping (up to 1,024 entries for two days). Dependencies start through the scheduler without status polling.

Max running has no on-canvas control yet; only the agents set it.

## Testing

- server/runs/runs.test.ts covers the store, cycles, the trigger, persistence and relaunch.
- server/agent/linkTools.test.ts covers the tools.
- web/src/links/links.test.ts covers the lines, the waits and the curve.
- e2e/links.spec.ts drives the demo with `AGENT_CANVAS_DEMO_TURNS=1`. That setting lets the
  demo's scripted turns move the cards, so finishing one card can start the next.

## Busy chats: stopping a turn, and messages that wait for one (server/agent/chatControl.ts)

The project orchestrator and the canvas agent can stop a chat's turn and message a chat while it
is busy. Both agents share the rules, which live in `ChatControl`; main supplies the engine side.

| Orchestrator (project.ts) | Canvas agent (controlTools.ts) | Asks the owner first |
|---|---|---|
| `stop_chat { id, reason? }` | `stop_session { id, reason? }` | yes |
| `continue_chat { id, prompt, attachments?, when?, after?… }` | `send_to_session { id, prompt, when?, attachments? }` | yes |
| `cancel_queued { run? \| id? }` | `cancel_queued { run? \| id? }` | no |

### Stop

Stop takes the Stop button's path (`engine.interrupt`). The provider records it as a stop by the
owner, so the card goes idle and is not marked interrupted. The session and its context stay
resumable, and the work on disk stays uncommitted.

- **A chat with no turn running** is left alone, and the result says so.
- **A turn this app does not run** cannot be stopped from here; the error says so. This covers a
  turn held by another app, or one started outside Agent canvas.
- **A turn waiting on the owner's permission or question** is stopped, and the result says that
  the request was withdrawn with it.
- **The result** gives the state after the stop and what was in flight (the activity and the last
  answer line).
- **The reason** becomes a note in the chat, "Stopped by the project orchestrator: …". The note is
  kept in `chatNotes.json` and merged into the chat by the chat hub, so it outlasts the engine's
  copy of the chat and a relaunch.

### Messages

A message goes out at once when the chat is free. When it isn't, `when` decides:

- **`after_turn`** (the default when busy): the message becomes a run with `message: true`
  (shared/runs.ts). It is sent by itself as its own turn once the chat is free.
  - The project's max running never holds it back.
  - Several queued messages go out in order, one turn each. A chat is never sent a second message
    before it has started the turn the first one began.
  - It outlasts a relaunch, and the `starting` state means it is never sent twice.
  - The result gives its position.
- **`now`**: the message is sent into the running turn, when this app runs that turn and the
  engine takes it (Claude reads it from its streaming input; Codex uses `turn/steer`). Otherwise it
  is queued, and the result says why: ACP agents, a turn held elsewhere, messages queued ahead, or
  a chat waiting on its owner.
- **`idle`**: the message is sent only if the chat is free; otherwise an error.

Other rules:

- **A chat waiting on its owner** (a permission, question or terminal prompt) is never answered
  for them. The message queues behind it.
- **Model and permission mode**: a new turn starts on the chat's saved model and permission mode;
  a steered message joins the running turn as it is.
- **Attachments** go along on every path.

### Where queued messages show

- The card shows a "Queued from orchestrator · …" chip. The card menu can cancel the queued
  messages.
- In a working chat, Enter or **Steer** sends into the current Codex or Claude turn.
  Claude decides when to consume streaming input. **Queue** or ⌘Enter (Ctrl+Enter off Mac)
  requests a separate turn. Named Codex logins use the [ACP steering extension](acp.md)
  when negotiated. Pending owner prompts and unsupported providers use the queue.
  Shift+Enter inserts a newline. An idle chat sends normally.
- Each queued message above the composer has **Steer**, **Edit** and **Remove** actions.
  Editing pauses that message and those behind it. Save or Enter commits the edit in its
  original position. Cancel or Escape resumes the original. A failed send needs an explicit
  retry. The draft and attachment references survive reopening and relaunching.
- `project_chats`, `read_session` and `canvas_overview` list them, and `cancel_queued` takes one
  back.
