# Safety levels

Each session has a safety level: **Strict**, **Auto** or **Turbo**. The owner picks it in New session and can change it later from the same Permissions menu in the chat composer. The card shows Strict and Full access as an icon and a word; Auto is quiet. The level is saved with the session's settings (`~/.agent-canvas/sessions.json`, `safety`), so a resumed session keeps it.

A saved Strict choice survives even when a chat falls outside the 1,000 most recently changed
settings records. This exception keeps the original restriction without extending the lifetime
of a Full access grant. It cannot recover settings already discarded by an earlier version.

The rules live in `shared/safety.ts` (pure), the gate in `server/safety/desk.ts`, the sandbox in `server/safety/`, and the interface in `web/src/safety/`.

## Default permissions for new chats

Settings → General → Sessions and permissions stores an optional `newChatSafety` in settings.json.
**App default (Auto)** removes the preference and keeps the original provider defaults.
Choosing **Auto** explicitly requests the Auto preset even with an unrestricted Codex configuration.
Full access requires its own confirmation for all projects and profiles. A previous per-chat
confirmation does not count.

Only New session and starting a fresh chat from Open threads use this preference. An explicit
choice in New session wins, including a downgrade. A manually queued chat carries that choice
from submission. Resumes and existing chats keep their own permissions. Agents, project
orchestrators, schedules and workflows never consult this preference. Keep it out of
`SafetyDesk`, provider defaults and session replay.

Native providers use a compatible offered preset or ask the owner to pick again. Named ACP
logins negotiate permissions after model selection and must confirm a compatible preset before
the first prompt. Other ACP agents keep their own mode. The picker controls Canvas safety only.

## What each level is, per provider

Checked against Claude Code 2.1.330 (Agent SDK 0.3.330), codex-cli 0.154.0 and ACP SDK 2.12.0 on macOS 26.

| | Claude | Codex | ACP agent |
| --- | --- | --- | --- |
| **Strict** | `permissionMode: 'default'` (or `plan`), no "Always allow". Claude Code's own sandbox: `sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed: false`, `network.allowedDomains: []` with `strictAllowlist`, `filesystem.denyRead` for secrets; `Read(...)` deny rules for the same paths. | `approvalPolicy: 'untrusted'`. Codex's own sandbox through a permissions profile defined on the thread (`agent-canvas-strict`, extends `:workspace`; `agent-canvas-strict-read` extends `:read-only`): network off, deny-read for secrets. Sent on `thread/start`, `thread/resume` and every `turn/start`. | Every `session/request_permission` is shown, without "Always". `terminal/create` runs inside `sandbox-exec` with Agent canvas's own profile (`server/safety/profile.ts`). `fs/*` stays in the session folder. |
| **Auto** | The mode picked (`auto` by default, `default`, `acceptEdits`, `plan`). No sandbox. | Auto sends `workspace-write` and `on-request`. A saved Read only selection stays read-only. | As before levels: requests are shown, paths outside the folder ask. |
| **Turbo** | `bypassPermissions` with `allowDangerouslySkipPermissions`. No sandbox. | `approvalPolicy: 'never'`, `sandbox: 'danger-full-access'`, always sent. | The agent's own allow option is given to each permission request; no sandbox. |

Not enforced, and said so in the interface (`safetyTruth`):

- Claude Strict: read-only commands (`git status`, `ls`) and reads inside the folder run without asking, inside the sandbox. Claude's own file and web tools, MCP servers and hooks are outside the sandbox; the approval covers the first two.
- Codex Strict: web search and MCP servers are outside the sandbox. A thread already loaded when Strict is picked gets the approval policy and the plain workspace sandbox at once; the deny-read profile applies from its next resume.
- ACP: whatever the agent does with its own built-in tools, in its own process. Agent canvas can only govern what the agent asks it for.
- Claude and Codex Strict hide every `.env` under the home folder from commands, the session's own included (their glob rules cannot except one folder). Agent canvas's own profile (ACP) leaves the session's own readable.
- An inherited Codex thread can have full filesystem access under the old Auto setting. The chip shows Full access when Codex reports that sandbox. Choosing Auto explicitly binds the workspace sandbox even when the CLI defaults to unrestricted access.

Strict fails closed. If `sandbox-exec` is missing, refuses the profile or cannot start, the command is not run and the chat says why (`SandboxUnavailable`). Claude Code and Codex stop the command themselves when their sandbox cannot be applied.

### The session's browser

The browser tools (docs/browser.md) follow the same level. Strict: the browser opens localhost, and the owner is asked for every other site, for a script run in the page by a Codex or ACP session, and before a dev or packaged build of Agent canvas is launched. Auto: sites the session's task names open, the owner is asked about the rest (once per site when they say "always"), and a script is asked about once per origin. Turbo: no questions. A session with no saved level counts as Auto. At every level the browser has an empty profile, a page can never cause a question, and what a page says is returned as marked, untrusted content. The gate is `server/browser/gate.ts`.

## Levels and the old modes

New session and the chat composer use one Permissions menu for Claude and Codex, including named logins. Its rows are **Strict**, **Auto**, **Full access**, in that order. Full access requires an owner pick and a one-time confirmation. Changing logins clears a draft Full access choice. A level change goes through the safety desk as one request. The engine applies the provider mode and reports the result.

Existing sessions keep compatible legacy modes such as Plan, Read only, Manual and Accept edits. The chip can show a restriction in parentheses. A native session without a saved level reads its level from its mode. Bypass and Full access count as Turbo unless Full access was inherited from Codex config. Strict is never inferred. A stale mode alone cannot grant Full access on a new launch.

Named Claude and Codex logins use the modes their ACP session advertises after model selection. Claude uses Manual or Plan for Strict, Auto where available, and Bypass for Full access. Codex uses Read-only, Workspace access and Full access respectively. Canvas checks the adapter's response before sending. An unavailable Full access preset fails the change. Reopening uses the confirmed ACP record within the saved level. A second, older mode in session settings cannot override it. Other ACP agents keep their separate Agent mode and Canvas safety controls in chat.

## Changing permissions while a session runs

Full access covers routine commands and edits in the selected chat. Sending a task into another project requires a separate one-time decision for its destination and exact text. A green Allowed row is a record of a decision already made. A pending decision still needs an answer. Provider and administrator rules remain in force.

The owner's pick in the Permissions menu takes effect for the session's next action, with no restart. "Full access" in that menu is the Turbo level: the provider's prompt-free mode (Claude: Bypass; Codex: the Full access preset), picked by the owner. How each provider takes a change, checked against Claude Code 2.1.330, codex-cli 0.154.0 and ACP SDK 2.12.0 with real processes:

| | A turn is running | Idle |
| --- | --- | --- |
| **Claude** | `setPermissionMode` reaches the running process and applies from its next tool call, raising or lowering. One exception: Claude Code refuses Bypass in a process not started for it ("not launched with --dangerously-skip-permissions"). Then the process is put in Ask and Agent canvas allows what it asks for, until the next message starts a process that has Bypass. | The same call; a refused Bypass starts with the next message's process. |
| **Codex** | Codex takes approval policy and sandbox per turn and cannot change a turn that is running (a `turn/start` sent meanwhile steers the turn and changes the thread's settings, and the turn goes on asking as before). The pick goes out with the next `turn/start`. Raised to Full access, Agent canvas allows the command and edit approvals the running turn asks for meanwhile. Lowered (to Auto, Read only or Strict), the running turn cannot be tightened: it finishes as it started, and the chat says to press Stop to end it now. | Sent with the next `turn/start`. |
| **ACP** | The level is the app's own to enforce, so each permission request, file and terminal call follows it as it arrives. Named adapters use `session/set_config_option` or `session/set_mode`. Codex takes a new sandbox on the next turn. | The same. |

- While a pick waits for the next turn, the chat's state carries `modeNext` (`shared/chat.ts`), and a clock replaces the arrow on the Permissions button. The menu, tooltip and chat notice explain when the change applies and what happens until then. It is cleared when the turn ends. The menu never shows a mode as in force that the session is not running under.
- A prompt that is already waiting when the level is raised stays the owner's to answer, on every provider. The new level applies to everything asked after it. Questions (`AskUserQuestion`, Codex's `requestUserInput`) are always shown.
- The menu shows the session's state, not the click. A change the provider refuses throws, the menu stays where it was, and the composer shows the reason. If Codex reports other settings than the preset a turn was started with (`thread/settings/updated`), the menu follows what Codex runs under and the chat says so.
- Allowing on the owner's behalf happens only in the engines, only while `modeNext.allowing` is set, and only a Full access pick sets it. That pick reaches an engine only through the page's own bridge call or the desk as `'owner'`, so the rules below are unchanged.

## Who may set a level

- Only the owner's own click raises a level. The Permissions menu explains Full access on first use. A project review explains it on every request.
- A session an agent starts gets at most Auto: `start_task`, `create_chat`, queued and scheduled runs all pass through `SafetyDesk.start(req, 'agent')`. A Turbo level or a Turbo mode in the request is dropped, and the agent is told.
- `set_safety` lets an agent lower a level. A raise, including Strict back to Auto, is refused.
- The app's own coordinators (the canvas agent, project orchestrators) have no level. On Codex, project orchestrators start and resume with project routing tools and disabled execution, nested-agent and configured MCP tools. Their turns request a read-only sandbox and an empty environment list.

When you add a way to start or change a session, route it through the desk with the right actor. Never pass `'owner'` for anything that did not come from the page's own bridge call.

## Project access reviews

For existing workers, a project orchestrator calls `request_full_access` with explicit ids from `project_chats`. Main holds one pending review per conversation for ten minutes. It lists the current choices, proposed Full access and unavailable chats. Externally owned chats and ACP agents without a supported Claude or Codex preset are skipped. A closed adapter confirms its offer on connection. A foreign project, coordinator, plan or unknown id rejects the request.

The inline control uses a separate subscription. The preload accepts one trusted click bound to the origin, review id and decision. No transcript, provider permission answer or tool can approve it. Cancellation, expiration and relaunch invalidate the request. Older Codex threads with a fixed tool list can submit the same proposal through the Codex compatibility handler in `server/agent/codex.ts`. Ordinary `set_safety` calls keep their lowering rules.

Main consumes the request before awaiting any change. Each eligible row goes through the picker’s serialized command and safety desk. Main checks scope, identity and permissions again after the chat opens, immediately before applying. The result reports skips, failures and next-turn changes separately. A failure leaves other successful changes in place. See `electron/accessRequests.test.ts` for the fixture MCP and provider tests.

## Tests

- `shared/safety.test.ts`: the mapping, migration and no-escalation rules.
- `server/safety/*.test.ts`: the gate, provider settings, the profile, and the real sandbox (`sandbox.test.ts` runs `sandbox-exec` against throwaway folders under the temp folder).
- `server/engines/{claude,codex,acp}/safety.test.ts`: what each engine sends per level, resume keeping the level, fail-closed.
- `server/engines/{claude,codex}/liveMode.test.ts` (and the Turbo cases of the ACP file): a running session's permissions changed in both directions, the waiting prompt left to the owner, the menu following what the provider runs under, and an agent's raise still refused.
- `web/src/safety/*.test.ts` and `e2e/safety.spec.ts`: the Permissions menu, the badge and full access confirmation.

Test the sandbox only against throwaway folders and harmless commands. Never point a test at real secrets.
