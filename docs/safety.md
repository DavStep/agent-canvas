# Safety levels

Each session has a safety level: **Strict**, **Auto** or **Turbo**. The owner picks it in New session and can change it later from the same Permissions menu in the chat composer. The card shows Strict and Full access as an icon and a word; Auto is quiet. The level is saved with the session's settings (`~/.agent-canvas/sessions.json`, `safety`), so a resumed session keeps it.

The rules live in `shared/safety.ts` (pure), the gate in `server/safety/desk.ts`, the sandbox in `server/safety/`, and the interface in `web/src/safety/`.

## What each level is, per provider

Checked against Claude Code 2.1.330 (Agent SDK 0.3.330), codex-cli 0.154.0 and ACP SDK 2.12.0 on macOS 26.

| | Claude | Codex | ACP agent |
| --- | --- | --- | --- |
| **Strict** | `permissionMode: 'default'` (or `plan`), no "Always allow". Claude Code's own sandbox: `sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed: false`, `network.allowedDomains: []` with `strictAllowlist`, `filesystem.denyRead` for secrets; `Read(...)` deny rules for the same paths. | `approvalPolicy: 'untrusted'`. Codex's own sandbox through a permissions profile defined on the thread (`agent-canvas-strict`, extends `:workspace`; `agent-canvas-strict-read` extends `:read-only`): network off, deny-read for secrets. Sent on `thread/start`, `thread/resume` and every `turn/start`. | Every `session/request_permission` is shown, without "Always". `terminal/create` runs inside `sandbox-exec` with Agent canvas's own profile (`server/safety/profile.ts`). `fs/*` stays in the session folder. |
| **Auto** | The mode picked (`auto` by default, `default`, `acceptEdits`, `plan`). No sandbox. | No preset is sent: the owner's Codex config applies as written, whatever it says. A preset the owner picks (Auto, Read only) is sent as before. | As before levels: requests are shown, paths outside the folder ask. |
| **Turbo** | `bypassPermissions` with `allowDangerouslySkipPermissions`. No sandbox. | `approvalPolicy: 'never'`, `sandbox: 'danger-full-access'`, always sent. | The agent's own allow option is given to each permission request; no sandbox. |

Not enforced, and said so in the interface (`safetyTruth`):

- Claude Strict: read-only commands (`git status`, `ls`) and reads inside the folder run without asking, inside the sandbox. Claude's own file and web tools, MCP servers and hooks are outside the sandbox; the approval covers the first two.
- Codex Strict: web search and MCP servers are outside the sandbox. A thread already loaded when Strict is picked gets the approval policy and the plain workspace sandbox at once; the deny-read profile applies from its next resume.
- ACP: whatever the agent does with its own built-in tools, in its own process. Agent canvas can only govern what the agent asks it for.
- Claude and Codex Strict hide every `.env` under the home folder from commands, the session's own included (their glob rules cannot except one folder). Agent canvas's own profile (ACP) leaves the session's own readable.
- Codex Auto over a `danger-full-access` config is full access. The picker says so; Strict overrides it for the session.

Strict fails closed. If `sandbox-exec` is missing, refuses the profile or cannot start, the command is not run and the chat says why (`SandboxUnavailable`). Claude Code and Codex stop the command themselves when their sandbox cannot be applied.

### The session's browser

The browser tools (docs/browser.md) follow the same level. Strict: the browser opens localhost, and the owner is asked for every other site, for a script run in the page by a Codex or ACP session, and before a dev or packaged build of Agent canvas is launched. Auto: sites the session's task names open, the owner is asked about the rest (once per site when they say "always"), and a script is asked about once per origin. Turbo: no questions. A session with no saved level counts as Auto. At every level the browser has an empty profile, a page can never cause a question, and what a page says is returned as marked, untrusted content. The gate is `server/browser/gate.ts`.

## Levels and the old modes

New session and the chat composer use one Permissions dropdown. Strict adds the provider’s sandbox to a compatible mode, including Plan or Read only when already selected. Selecting an ordinary provider preset exits Strict. Full access explicitly enables Turbo and gets its one-time confirmation. An inherited Codex full-access configuration also displays Full access. ACP has two separate controls. **Agent mode** sets the adapter’s mode. **Provider default** leaves it to the new provider session. **At start** means Canvas has no mode list for this connection yet. For Claude, Manual asks before changes, Accept edits automatically accepts file edits, Plan prepares a plan before changes, and Auto delegates permission decisions to Claude. A selected mode must be accepted before the first prompt. **Canvas safety** controls the permission requests, file operations and terminals the adapter passes to Canvas. Changing it leaves Agent mode alone. In a chat with Claude Code's adapter, whose modes are permission modes, the composer folds both into one **Permissions** chip: Strict, Manual, Accept edits, Plan, Auto, Full access. A mode sets Claude's mode and brings Canvas safety to Auto; Strict keeps the mode (Bypass goes back to Manual, since Bypass never asks); Full access is Turbo, with its one-time confirmation, and switches Claude to Bypass when the adapter offers it. Other ACP agents keep the two chips.

Existing sessions were not migrated on disk. A session with no saved level reads its level from its saved mode: Bypass or Full access is Turbo, everything else is Auto. Strict is never inferred. Full access that is simply the owner's Codex config is Auto.

## Changing permissions while a session runs

The owner's pick in the Permissions menu takes effect for the session's next action, with no restart. "Full access" in that menu is the Turbo level: the provider's prompt-free mode (Claude: Bypass; Codex: the Full access preset), picked by the owner. How each provider takes a change, checked against Claude Code 2.1.330, codex-cli 0.154.0 and ACP SDK 2.12.0 with real processes:

| | A turn is running | Idle |
| --- | --- | --- |
| **Claude** | `setPermissionMode` reaches the running process and applies from its next tool call, raising or lowering. One exception: Claude Code refuses Bypass in a process not started for it ("not launched with --dangerously-skip-permissions"). Then the process is put in Ask and Agent canvas allows what it asks for, until the next message starts a process that has Bypass. | The same call; a refused Bypass starts with the next message's process. |
| **Codex** | Codex takes approval policy and sandbox per turn and cannot change a turn that is running (a `turn/start` sent meanwhile steers the turn and changes the thread's settings, and the turn goes on asking as before). The pick goes out with the next `turn/start`. Raised to Full access, Agent canvas allows the command and edit approvals the running turn asks for meanwhile. Lowered (to Auto, Read only or Strict), the running turn cannot be tightened: it finishes as it started, and the chat says to press Stop to end it now. | Sent with the next `turn/start`. |
| **ACP** | The level is the app's own to enforce, so each permission request, file and terminal call follows it as it arrives. The agent's own mode changes with `session/set_mode`. | The same. |

- While a pick waits for the next turn, the chat's state carries `modeNext` (`shared/chat.ts`), the menu shows "next turn" beside the pick with the reason in its tooltip, and a notice in the chat says what happens until then. It is cleared when the turn ends. The menu never shows a mode as in force that the session is not running under.
- A prompt that is already waiting when the level is raised stays the owner's to answer, on every provider. The new level applies to everything asked after it. Questions (`AskUserQuestion`, Codex's `requestUserInput`) are always shown.
- The menu shows the session's state, not the click. A change the provider refuses throws, the menu stays where it was, and the composer shows the reason. If Codex reports other settings than the preset a turn was started with (`thread/settings/updated`), the menu follows what Codex runs under and the chat says so.
- Allowing on the owner's behalf happens only in the engines, only while `modeNext.allowing` is set, and only a Full access pick sets it. That pick reaches an engine only through the page's own bridge call or the desk as `'owner'`, so the rules below are unchanged.

## Who may set a level

- Only the owner's own click raises a level (the Permissions menu). Turbo is explained once before it is first turned on.
- A session an agent starts gets at most Auto: `start_task`, `create_chat`, queued and scheduled runs all pass through `SafetyDesk.start(req, 'agent')`. A Turbo level or a Turbo mode in the request is dropped, and the agent is told.
- `set_safety` lets an agent lower a level. A raise, including Strict back to Auto, is refused.
- The app's own coordinators (the canvas agent, project orchestrators) have no level. On Codex, project orchestrators start and resume with project routing tools and disabled execution, nested-agent and configured MCP tools. Their turns request a read-only sandbox and an empty environment list.

When you add a way to start or change a session, route it through the desk with the right actor. Never pass `'owner'` for anything that did not come from the page's own bridge call.

## Tests

- `shared/safety.test.ts`: the mapping, migration and no-escalation rules.
- `server/safety/*.test.ts`: the gate, provider settings, the profile, and the real sandbox (`sandbox.test.ts` runs `sandbox-exec` against throwaway folders under the temp folder).
- `server/engines/{claude,codex,acp}/safety.test.ts`: what each engine sends per level, resume keeping the level, fail-closed.
- `server/engines/{claude,codex}/liveMode.test.ts` (and the Turbo cases of the ACP file): a running session's permissions changed in both directions, the waiting prompt left to the owner, the menu following what the provider runs under, and an agent's raise still refused.
- `web/src/safety/*.test.ts` and `e2e/safety.spec.ts`: the Permissions menu, the badge and full access confirmation.

Test the sandbox only against throwaway folders and harmless commands. Never point a test at real secrets.
