# What Canvas changes in a provider session

**Canvas can change what a provider does.** A chat can have a different model, tools, permissions, instructions and environment than a terminal session in the same folder. A workflow can create several such chats. Most of the overrides live on a request, process or thread. Commands, saved approvals, resumed history and explicit runtime updates can outlive it.

This review follows the code in the 0.4.12 checkout and the local fixes described in the [architecture review](architecture-review.md). Evidence comes from source, fake providers, temporary repositories and demo sessions. No real account was used to test the providers. The descriptions below concern the requests Canvas sends. An adapter may handle a field differently.

## Follow a request

1. A [new session or chat command](../electron/sessionCommands.ts) resolves the login, model and effort. The [safety desk](../server/safety/desk.ts) distinguishes the owner's action from a worker request. Agents cannot raise a level. Owner-queued launches retain their actor. Reusing an existing worker can use authority the owner already granted it.
2. A [project orchestrator](../server/agent/project.ts) can select or start workers in its project. Its own tools and instructions differ from a normal worker's. The global canvas agent also has a separate tool set. A worker can receive task context, attached files, selected knowledge and prior answers. These additions consume context and can steer the answer.
3. A [workflow](workflows.md) turns a template into ordinary linked runs. The [runner](../server/workflows/runner.ts) prepares prompts and holds steps. The [scheduler](../server/runs/scheduler.ts) dispatches when dependency and capacity checks pass. A step's reported result is a claim by the worker. Use independent checks for a build, release, or destructive action. A script progress [adapter](../server/agent/wizardRelease.ts) only recognizes output. Recognizing a heading cannot run a command.
4. The provider adapter starts or resumes the session. The [child environment](../server/childEnv.ts) uses an allow-list and a login PATH fallback. Tools that rely on extra shell variables may fail. The normal worker also receives app tools such as the browser and design servers where supported. These are app integrations with their own checks. Their presence does not certify a provider sandbox.

## Where behavior can diverge

| Path | What Canvas sends | Impact and guard |
| --- | --- | --- |
| [Codex worker](../server/engines/codex/engine.ts) | Explicit presets for Canvas safety levels, model and effort choices, optional MCP servers and communication rules. | A thread-level developer instruction replaces configured text. On start and resume with rules, read the relevant working directory's config and combine both. A failed required read now stops the request with a retryable error. Menus and history can still open. An options lookup cannot overwrite another open thread's mode. Native model and thinking choices made mid-turn carry a hint across panel changes until the turn ends. |
| [Codex coordinator](../server/agent/codex.ts) | Its own developer instructions and dynamic tools. A project coordinator disables configured MCP servers, shell, native multi-agent features, apps, plugins and several other capabilities. | This role intentionally changes the tool set and replaces the configured developer prompt. A missing config read now blocks project setup. Do ordinary implementation in a worker. Dynamic tools register on start, so a pre-existing thread may need a new coordinator thread to see a newly added tool. |
| [Claude worker](../server/engines/claude/session.ts) | Claude Code preset with appended rules, permission callback, selected mode, and Strict restrictions where applicable. A pinned Claude model with effort also sets child model and effort variables. | Child agents can inherit the pinned choice. A process already running can retain old rules. Verify after a process restart. The [coordinator options](../server/agent/agent.ts) give a project coordinator an empty built-in tool list and strict MCP configuration. The canvas agent instead excludes Agent and Task. |
| [ACP](../server/engines/acp/engine.ts) | Session tools and adapter-specific prompt fields. Ordinary rules use `_meta.systemPrompt.append`. Non-Claude project coordinators receive a `systemPrompt` field. | Ordinary rules may be ignored by adapters such as Gemini CLI or codex-acp. Never rely on prompt text to enforce access. Test a specific adapter before promising parity. A failed tool setup now releases partial offers and resets pending-start bookkeeping so sign-out can proceed. |

### What can persist

- A worker can edit the checkout, run hooks and invoke other tools within its effective permissions. A scheduled prompt can do this later. Stop interrupts an identifiable active turn. It cannot undo commands already run. For risky steps use Strict where supported, review the actual target and keep owner review before publishing.
- Native thread and transcript changes are visible when those sessions reopen. A provider's permanent approval option can change its saved rules. Inspect the approval wording. A one-time Canvas asset search never offers permanent approval.
- [Runtime management](../electron/runtimes.ts) has separate actions for supported installations, including package-manager updates. These can affect the CLI outside Canvas. Regular workflow dispatch has no implicit provider upgrade step. No installation, approval change, account change or provider upgrade was performed for this review.

## Background actions and role boundaries

Use the scoped data tools first. Opening a panel, changing the camera, lighting a target, switching chats or staging a card is appropriate only when the owner asks for that view. Keep their draft, clipboard and running game intact.

| Task | Canvas agent | Project orchestrator | Work chat |
| --- | --- | --- | --- |
| Inspect | `canvas_overview`, `read_session`, `project_status` across the canvas | `project_chats` for worker details, `project_status` for zones and Run state | `project_status` returns scoped counts, zone and icon ids, Run state and the caller's chat id. No sibling transcripts. |
| Contact another project | Ask for information or request work through Canvas | Same, plus `reply_to_project` for the current request | Same outbound tools. A delegated worker may use `offer_project_result` for an approved summary. |
| Change a zone icon | `set_project_icon` for a zone by id | Only unambiguous project folder zones | Same zone scope, with Strict approval |
| Pin a chat or mark it manually | `chat_flags` and `set_chat_flags` by chat id | Own chat or a worker in this project | Own chat only, with Strict approval for changes |
| Notes and boards | Existing `list_notes`, `create_note`, `update_note`, `delete_note` | `read_attached_note` on owner-shared sources, `read_mind_board` (also lists chat media with `session`), `upsert_mind_board`, `undo_mind_board` | Existing `get_metadata`, `use_design`, `get_screenshot`, `download_assets` and related design tools. Give board and node ids to work independently of selection. |
| Preview and evidence | `read_ui` also identifies the open chat preview | Ask a worker for isolated evidence when needed | `browser_open`, `browser_screenshot`, `browser_record` and `browser_walkthrough` use the session's separate browser. `artifact_directory` supplies the session folder for a file link. |

The [background commands](../server/agent/background.ts) add the status, icon, flag and artifact location operations. Previously the zone tools lacked icon edits and chat menu preferences had no tool. Notes, board operations, isolated browser captures, file links and task attachments already worked without driving the owner's screen.

For example, “Give this project the castle icon” uses `project_status` then `set_project_icon({id:"folder:demo",icon:"castle"})` with a returned id. “Pin the build chat and clear its reminder” uses `set_chat_flags({id:"codex:example",pinned:true,attention:false})` on an eligible chat. `pin_card` affects only the voice stage. Manual reminders never answer an approval or mark a reply seen. A combined edit fails as a unit if the chat cannot be pinned. Repeating a desired value has no effect. Flags require the existing page to answer through AG-UI because it owns the saved choices. A missing page gives an error and stays closed.

Run status reads only results already tracked in memory. An empty list means there are no known results. No watch, log, URL, command, capture or game input is involved. The owner's live preview, login and game state remain private. Capturing that exact state requires owner involvement. For delivery, create the session folder if needed and link the saved file by expanded absolute path. No generic tool for reading, copying or opening arbitrary files is exposed. Existing sharing, safety, cross-project asset and elevation confirmations still apply.

Claude receives the `canvas` coordinator tools or work servers in-process. ACP receives the corresponding stdio offers on new, load and resume where the adapter supports them. Codex receives dynamic coordinator tools on start. Its resume protocol retains the old dynamic list, so the same Canvas stdio transport supplies the scoped background tools, including project requests, on restore. Project-configured servers stay disabled for project coordinators. Workers use the existing `canvas_design` offer beside `canvas_browser`, including on resume. Adapter support for extra instructions varies, so the tool descriptions carry the scope too.

## Looking up assets in another project

A project orchestrator's worker list and assignment controls remain project-scoped. For a request to locate an asset in a named project, use `find_project_assets` from the project tools or [canvas_design](design-mcp.md) in a work chat. Search by project folder name and a literal part of a filename or directory. The [lookup](../server/agent/projectAssets.ts) requires one approval in the originating chat for each search, including in Turbo. The owner sees the destination and query. Declining ends that request.

Only one matching Canvas project is accepted. The lookup rechecks the target after approval and lists at most 50 matching regular-file paths from Git's index. Hidden paths, symlinks, untracked files and unsupported extensions are excluded. A tracked name can still refer to missing content, an LFS pointer or an outdated version. Treat returned paths as data. This tool does not return bytes, inspect the other project's conversations, change either checkout, grant reuse rights or establish that a file was supplied to the model.

Use a direct lookup for names. For a rights check or a local export, use [project requests](project-requests.md). A question grants no worker start. The owner can authorize one task in the target project separately. A result can report the outcome and an approved short answer. File transfer remains a separate owner decision.

## Regression checks

Run `npm run typecheck`, then `npm test -- --maxWorkers=6`. In particular, keep the Codex start and resume tests with two directories and a failed read, the ACP setup and sign-out tests, per-session command ordering, the [asset lookup tests](../server/agent/projectAssets.test.ts) and the [workflow runner tests](../server/workflows/runner.test.ts). For provider upgrades, use a separate disposable login and project to compare the received instructions, advertised tools, model and effective mode for each role. Never infer a live provider's behavior from the demo.
