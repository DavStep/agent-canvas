# Changelog

## [0.4.29] - 2026-12-23

### Fixed

- Finished checklists leave the composer automatically. Open the plan in conversation history to inspect a step or undo a review. Reopened work returns above the composer.

## [0.4.28] - 2026-12-23

### Fixed

- Installation steps show when the updater is waiting for busy sessions and confirm the running build after relaunch. A timeout or missing confirmation explains what to check next.
- Review steps no longer show an installation that the worker explicitly ruled out or a pending merge that the step never required.

## [0.4.27] - 2026-12-23

### Changed

- Both zone menus show working sessions alongside the total. All zones shows a working count above each active zone, readable down to 30% zoom.
- Zooming and switching zones require fewer updates to the board, including while a preview runs.
- Chat and orchestrator cards size themselves to their content. Previously stretched cards keep their placement and return to their normal size. Previews remain resizable.

### Fixed

- Fit and Arrange leave room for working counts below the toolbar.

## [0.4.26] - 2026-12-23

### Changed

- Chats show recent messages first while older history loads. Starting a session shows the prompt and a Starting card immediately, then updates that same card when the provider responds.
- Checked plan steps keep Undo on the same line. Narrow chats show a compact Staged label with version details on hover or keyboard focus.

### Fixed

- Expand videos in replies and sent attachments beyond the chat pane without losing playback position.
- Project workers can find available models for authorized Claude logins when the default is unavailable. An approved pending request can get one routing check from the main Canvas agent, with the result scoped to the original sender.

## [0.4.25] - 2026-12-22

### Added

- Mark a finished plan step as checked in chat and undo the check later. The board and chat remember the review after reopening.

### Fixed

- Existing Tonir Studio projects now show the same labels and orange icon on the board and in project pickers, while keeping custom names and icon choices.

## [0.4.24] - 2026-12-22

[Download for Mac (Apple silicon)](https://github.com/DavStep/agent-canvas/releases/download/v0.4.24/agent-canvas-macos-arm64.dmg) · [SHA-256](https://github.com/DavStep/agent-canvas/releases/download/v0.4.24/agent-canvas-macos-arm64.dmg.sha256)

This release includes the changes from local builds 0.4.22 and 0.4.23.

### Changed

- Claude model and thinking level choices now reflect what each login's launch CLI offers. Saved model permissions still apply.
- Verified Tonir Studio folders and plugins show their display names while keeping custom names and folder bindings.

### Fixed

- Large screenshots arrive as images. Queued sends and retries keep the original files.
- The Full access menu explains when a cross-project task needs approval. The decision covers one exact task, so launching it needs no second Canvas confirmation. Matching retries reuse the existing receipt.
- Resumed Codex chats can look up approved project assets again. Approval messages distinguish timeouts, provider blocks and declined requests.
- Plan steps keep the correct assignment and verification result across chat reuse and coordination notes. Retrying a pending project task after a restart avoids duplicate workers.
- Working session cards keep a steady height as tool activity changes.

## [0.4.23] - 2026-12-21

### Fixed

- Resumed Codex project chats can request approved asset names again. Canvas respects the provider's approval policy and asks separately before sharing project data.
- Project approvals now distinguish a declined request from a timeout, an unavailable prompt or a provider block. Expired prompts disappear from the chat.
- Coordination notes during a Codex turn no longer break the link between an assignment and its result.
- Working cards stay the same height as tool activity and progress text change.

## [0.4.22] - 2026-12-21

### Fixed

- Plan steps keep their original assignment, queued run and verification result when a chat is reused. On startup, Canvas restores missing links from recorded handoffs.
- Retrying a pending project request after a restart no longer launches a second worker for the same task.

## [0.4.21] - 2026-12-20

[Download for Mac (Apple silicon)](https://github.com/DavStep/agent-canvas/releases/download/v0.4.21/agent-canvas-macos-arm64.dmg) · [SHA-256](https://github.com/DavStep/agent-canvas/releases/download/v0.4.21/agent-canvas-macos-arm64.dmg.sha256)

### Changed

- Find a project by its folder name or the name shown on its zone. Canvas ignores differences in case, spaces, middle dots, underscores and hyphens. It checks for a unique match again after approval.
- Failed project handoffs now explain what happened and what to do next. Canvas distinguishes a blocked reply or failed launch from a declined request without sharing private provider output.

### Fixed

- Each cross-project worker launch is tied to one active request. Canvas sends the exact task you approved and prevents duplicate launches.
- A plan step that asks for a release readiness check now uses the assigned worker’s own verification. A step that explicitly asks to publish still requires release evidence.

## [0.4.20] - 2026-12-19

### Added

- Use the new MCP tools to find a project, ask a question or request work. Review the destination and exact message before sending. The reply comes back to the chat that asked.
- Open linked chats together on a board. **Back** returns you to the previous board and camera position.

### Changed

- Chat shows one download card per delivered file in a turn. Routine verification links stay in the conversation without becoming download cards. Requested reports still download normally.

### Fixed

- **Continue** reconnects interrupted work to the original plan step. Both plan views follow the latest attempt, and dependent work waits for the linked results.
- Project requests recheck both project assignments before sharing approvals, retrying replies or restoring a pending delivery after restart. Repeated requests cannot reuse another chat’s receipt.
- Finished conversation cards and chat dividers agree on **Done** and **Delegated**.

### Also included since the last public Mac release

- Set **Default permissions for new chats** in **Settings → General → Sessions and permissions**. Full access requires a separate confirmation. Existing chats keep their permissions.
- Edit project icons and colors in either zone picker. Background tools can inspect projects, update chat flags and locate the artifact folder without switching views.
- Play and seek through sent videos in reopened chats. The viewer restores your playback position and warns about incomplete recordings.
- Board dragging and streaming chat updates do less layout work. Plan checks survive report generation.

## [0.4.19] - 2026-12-18

### Added

- Choose **Default permissions for new chats** in **Settings → General → Sessions and permissions**. Strict, Auto and Full access apply to new chats you start. Full access requires confirmation. **App default (Auto)** clears the preference. Existing chats and automated work keep their permissions.
- Edit project icons and colors in either zone picker. Scoped background tools can check project status, change icons and chat flags, and find the current chat’s artifact directory.

### Changed

- Board dragging and chat streaming do less layout work. The Run toolbar floats above the device frame.

### Fixed

- Saved project icons remain available when upgrading. Plan verification survives report generation.
- Sent videos in reopened chats support expanded playback, seeking and playback position restoration. Incomplete recordings show a warning.

## [0.4.16] - 2026-12-16

### Fixed

- Named Codex chats can now steer a running turn on supported Codex ACP 2.x adapters from 2.12.1 that advertise steering. Press **Enter** to steer, **⌘Enter** or **Ctrl+Enter** to queue a separate turn, or **Steer** on a queued message to send it into the current turn without replacing your draft.
- Unsupported adapters and pending questions or approvals keep follow-ups queued. If Codex cannot confirm delivery, check the conversation before retrying.

### Added

- ACP session cards show the Git branch of the session folder, including linked worktrees.

## [0.4.15] - 2026-12-15

### Added

- Choose **Mark as needs attention** beside Pin on a board card or in Sessions. An amber bookmark stays through reading, replies and restarts until you choose **Clear attention mark**.
- Use the bookmark filter in Sessions to find marked chats in the selected zone. Marks leave pins, approval prompts and automatic Needs you counts unchanged.

### Fixed

- Focused boards now lay out cards and headings around items parked partly over the grid, including after resizing or reopening a board. Tidy preserves parked positions and Fit still includes them.
- Actions in compact orchestrator tabs apply to the selected chat.

## [0.4.14] - 2026-12-15

### Added

- During a turn, press **Enter** to steer where supported, **⌘Enter** or **Ctrl+Enter** to queue a separate follow-up, and **Shift+Enter** for a new line. Codex can steer live, Claude controls when it reads input, and ACP queues follow-ups. Questions and approvals take priority.
- Use **Steer**, **Edit** or **Remove** on queued messages. Editing keeps their order, attachments and your other drafts across restarts.
- Download files directly from new or reopened chat replies with Save As. File links show the name, size and available Open and Reveal actions.
- Project orchestrators can propose Full access for up to 50 chats in one review. Only the owner can approve. Reviews expire after ten minutes, and each chat is checked again before its permissions change.

### Changed

- Drag cards, notes, previews and running apps beyond any edge of a focused board. Tidy leaves them in place, Fit includes them, and dragging them back inside returns them to the grid.
- The Run preview keeps its controls beside the project name when they fit and wraps them together on narrower panels.
- A clock marks permission, model and thinking changes that take effect next turn. The menu explains what applies while the current turn runs.
- The README now shows a sample board and chat with setup instructions and a direct Mac download.

### Fixed

- Send stays visible in narrow chats while a turn is running.

## [0.4.13] - 2026-12-14

### Fixed

- Codex chats now reopen with their saved model, including on named logins. This prevents a model-switch warning when the login has a different default.
- Chat and New session now choose the same thinking level when you switch to a model that lacks the previous level.
- Stopping a workflow also stops a session that finishes launching after you click Stop. Skipping or retrying steps preserves required reviews and dependencies.
- Scheduled runs now follow the selected provider’s reset time. Project limits count linked worktrees together and keep unrelated projects with the same name separate.
- Session cards and chat dividers agree on Done and Delegated. When several permission requests arrive together, each decision applies to the request shown and stays in chat history.
- The updater rechecks the build files after waiting for active sessions to finish.

## [0.4.12] - 2026-12-13

### Changed

- Claude and Codex now offer the same three Permissions choices in New session and chat, including named logins. The choices are Strict, Auto and Full access.
- Codex model and thinking menus use the combinations available to the selected login.

### Fixed

- Choosing Auto in Codex now applies workspace limits even when the provider defaults to full access. Sessions keep confirmed permission changes through startup and resume.
- Comparison tables and cards show saved recordings and images beside the matching rows.

## [0.4.11] - 2026-12-13

### Fixed

- Image previews now appear alongside choices in chat, including questions written in Markdown. Open a preview at full size without selecting an answer.
- Linked images and recordings stay visible with Process collapsed. Earlier visual choices keep their previews when you reopen a conversation or move on to a later message.

## [0.4.10] - 2026-12-13

### Changed

- When uncommitted files hold up an update, the update dialog links to the session editing each file. For files without an active editor, you can assign a review, follow its progress or retry a failed start.

### Fixed

- Queued plan steps recover the result of their assigned turn after a restart. The project card and chat show the same verified outcome even when the worker later takes another task.
- The queue rejects a task that would wait for itself and marks existing circular self-dependencies as blocked.

## [0.4.9] - 2026-12-12

### Changed

- Opening Settings → Models refreshes the Codex model list and each model’s supported thinking levels. Newly available models can be added to the allowed list while keeping the current default.

## [0.4.8] - 2026-12-12

### Changed

- Settings checks each native runtime’s release channel and shows whether an update is available before offering to install it.

### Fixed

- A stopped worker stays quiet on the board and can be continued from its chat. Plan steps retain the result of their assigned turn when another request uses the same worker.

## [0.4.7] - 2026-12-12

### Fixed

- Project cards show the current orchestrator’s plan when a checkout has been registered under multiple paths. Earlier conversations keep their own plans and linked chats.

## [0.4.6] - 2026-12-12

### Changed

- Settings shows the sign-in state for each provider profile. New session labels the native login “This Mac”.
- Settings lists the Canvas and terminal copies of Codex CLI and Claude Code with their installed versions and update routes.
- A running chat shows the agent and its current activity on one line. When the turn finishes, checks, screenshots and file changes appear under Process.

### Fixed

- A Codex chat opened during a running turn follows it through completion or interruption. A late update from an earlier turn leaves the current turn’s status intact.

## [0.4.5] - 2026-12-11

### Added

- Switch subscription: every orchestrator, the canvas agent included, can move to another login (Claude, Codex or a named profile) and keep its conversation. The chat's backend menu reads "Continue on" with each login's usage left; a project orchestrator has the same section at the top of its ⇄ menu. Between two logins of the same provider the transcript itself is carried over; otherwise the new login gets a brief of the recent exchange and open plan steps. A usage-limit notice offers the switch, and nothing switches by itself.
- A chat's composer shows separate Model, Thinking and permissions chips, as New session does. Thinking lists only the levels the model allows, and a model switch keeps the level when it can. An orchestrator's fixed model shows as locked chips.

### Changed

- Board cards are sorted by priority and read left to right, row by row: pinned, blocked, questions, answered, done, working, idle, then the chat you last used. A card's number is its position on the board. A manual zone no longer pushes its first card to the second row.

## [0.4.4] - 2026-12-11

### Changed

- Boards follow Figma: a plain drag on empty space draws the selection box (hold Shift to add to what is selected), and Space with a drag, or the middle mouse button, pans the board from anywhere on it. The trackpad and wheel still scroll it. On the canvas, Space-drag over a tile whose board runs past it moves that board; otherwise it pans the canvas.

## [0.4.3] - 2026-12-11

### Added

- Select several layers on a board: hold Shift and drag across empty space to draw a box around them, or Shift-click to add or remove one. Dragging or the arrow keys move them all together, Delete removes them all after asking, and Escape clears the selection.

### Changed

- A zone's first row of chats runs to the right of its orchestrator, and the next row starts at the left edge right under it, as before 0.4.1. Beside a tall board preview or diagram, the next row still starts beside it, so that space fills.

## [0.4.2] - 2026-12-11

### Changed

- A board's tile on the canvas takes any width and height: drag its right edge, bottom edge or corner. Its height no longer follows the board.
- The board pans and zooms inside its tile: pinch over it (or hold ⌘ and scroll) to zoom about the pointer, then scroll or drag empty space to move around. While the whole board is in view, scrolling and dragging still move the canvas. A zoom control (−, zoom level, ＋, Fit) shows at the tile's bottom left on hover. Pinch zoom works in the expanded editor too.
- Clicking or dragging on a board takes a whole screen, not the image inside it. Double-click goes one frame deeper, ⌘-click takes the layer under the pointer, and Escape steps back out to the frame around it. The pointer outlines what a click would take.

### Fixed

- Dragging a board's background no longer moves the frame everything sits on; it moves the view.

## [0.4.1] - 2026-12-11

### Changed

- A zone's next row of chats starts beside a tall card at its left edge (the orchestrator, a board preview, a diagram) instead of below it, so the space beside it fills.

## [0.4.0] - 2026-12-11

### Added

- Every session gets a design server, canvas_design, beside its browser tools, with Figma's tool names. An agent can read a design board as React and Tailwind code with its images and colour variables (get_design_context), as an outline (get_metadata), as a PNG the app draws (get_screenshot), and by its variables, linked code components and comments. It can search every board in the project, draw and edit screens in steps you can undo, turn a Mermaid flowchart into a board, and gather design-system rules. With nothing named, the tools read whatever you last clicked on a board. Under Strict, an agent's edit asks you first.
- Design boards hold shapes and vectors, styled text, frames inside frames with auto layout (rows or columns, gap, padding, alignment, hug, fill or fixed size), components with instances that keep their own changes, colour variables with modes such as Light and Dark, and comments pinned to layers. The editor adds Shape, Auto layout, Row/Column, Component, Add instance, Detach and Comment. Boards that use these open only in this version or later.
- A zone's older sessions and finished tasks fold into a card deck showing how many there are and how long they have sat; a single finished task shows as its own chip.

### Changed

- Picking an orchestrator with no conversation yet switches the chat in place to a draft that starts it on your first message.

### Fixed

- The orchestrator switch menu always keeps the open chat checked, even when its sign-in is gone.
- A turn that only writes notes (knowledge, a walkthrough, a changelog) after its checks stays verified instead of turning Unchecked.

## [0.3.17] - 2026-12-10

### Fixed

- Opening a chat beside a focused project no longer lifts the canvas agent's globe in the corner.

## [0.3.16] - 2026-12-10

### Changed

- New session asks for a project, not a folder: the list shows project names, and Other folder… picks anything else. Started from inside a project, it starts there with no picker.

### Fixed

- A project whose recent sessions ran in removed copies starts in the project's own folder instead of asking for one.

## [0.3.15] - 2026-12-10

### Fixed

- Scrolling up in a chat while it streams stays where you put it instead of snapping back to the newest message.
- New session no longer offers a folder that has been removed, such as a temporary checkout a session ran in; it starts in the project's folder that is still there.

## [0.3.14] - 2026-12-10

### Changed

- The board orders each project's chats pinned first, then finished or waiting on you (done, answered, blocked, a question, stopped), then working, then idle, each by when you last opened it. A chat moves only when it is pinned or unpinned or its state changes; opening a chat or returning to the window no longer reshuffles the board, and Tidy sorts a zone afresh.
- Chats fill the board row by row: the first row runs right from the orchestrator, and the next starts at the left edge under it.
- With Clean answers, a running turn folds behind one live line with the step it is on, and opens to every step so far.
- A finished chat ends on its answer; the files-changed list sits at the foot of the last turn's Process.
- In chats with Claude Code's ACP adapter, Claude's permission modes and Canvas safety are one Permissions chip.
- The model and thinking chip can change while a turn runs; it applies to the next turn where the provider cannot switch mid-turn.
- Go-ahead questions in the questions panel offer Yes and No.
- New session puts the agent's name on the folder row, and the dialog is shorter.
- In Settings → Account, Add is a dashed tile in the grid, Refresh is an icon button aligned with Close, usage rows stack their label over the meter, and API key cards match subscription cards' width.
- The quota popover shows usage only; accounts are managed in Settings.

### Fixed

- Opening a wide chat keeps the Sessions drawer and the board's top bar.
- The orchestrator and Worker menus no longer hang on "Checking provider options…" and agree with Account.

## [0.3.13] - 2026-12-10

### Added

- Project orchestrators run on any signed-in subscription, including named profiles. Switch orchestrator lists each one with the login it runs on, and a project's other orchestrator conversations hang under its orchestrator card as small boxes with their login and state.
- Settings → Account has one Add menu for a Claude or Codex subscription or an Anthropic or OpenAI API key. API keys show as their own narrower cards; removing an account or key is a press and hold. Codex logins can be signed out.
- Settings shows the app's version at the foot of its sidebar, with Update when one is available.
- The questions panel marks the option an agent recommends.

### Changed

- New session is a two-pane sheet like Settings: agents down a glass sidebar, and beside them the folder, the agent's details and the composer. It opens on the Orchestrator, listed first.
- Questions from an agent sit in their own panel above the composer instead of taking over the message box, so a draft is never touched. Questions that arrive while you type fold to a one-line notice. Options are rows with a dot toggle and a neutral fill; Other switches on when you type in it.
- A session's own question requests read in the thread the same way as questions at the end of an answer.
- The project orchestrator chat is named for its project. Switch orchestrator is an icon in the header, and the worker choice is a "Worker · Auto" picker in the composer.
- The composer's chips stay on one line, with icons for Agent mode and Canvas safety; in a narrow chat they become round icon buttons.
- The composer suggests a likely next message from the provider instead of copying an answer's Suggestion.
- The corner planet's moon is drawn on the globe's LED grid.
- The ACP permissions menu lists only Strict, Auto and Full access; the summary moved to the chip's tooltip.

### Fixed

- An ACP card no longer says Done while its chat says Blocked, and work an ACP agent begins without a prompt shows as Working.
- Everything beside the Sessions drawer glides with it instead of jumping.

## [0.3.12] - 2026-12-09

### Added

- Project mind boards are design sheets: frames hold screenshots, regions cut from them and components drawn from their description, styled by the frame's tokens. Paste and drop add media, parts move and resize, and Undo takes back the latest change, yours or an agent's. Agents read and edit boards over MCP, and their edits show as they save.
- Each project's mind boards sit on its zone among its sessions, edited in place at the canvas's zoom. Expand opens the full editor; Hide takes a board off the canvas, and Files → Boards shows or hides each one.

### Changed

- New session shows the same three controls for every agent: model, thinking level and permissions, on one row with attach, the microphone and Start. They no longer wrap onto a second row. A control with nothing to choose stays in place, greyed out. ACP agents start in their own default mode; the separate Agent mode control is gone from New session.
- Questions from an agent, whether asked directly or at the end of an answer, now appear in the composer one at a time, with their options, a field for your own answer, and Back, Skip and Next. A suggested answer shows with its question. Nothing is sent until the last question, and the answers go back together in one message. The chat keeps a read-only record of what was asked and answered.

## [0.3.11] - 2026-12-07

### Fixed

- New session labels Agent mode and Canvas safety separately. Provider default uses the new session’s own mode. When the adapter has yet to advertise choices, Agent mode shows At start.
- An explicit agent mode is applied after model configuration. If the adapter refuses or reports another mode, Canvas stops before sending the first prompt.
- Named Claude logins include the model and thinking choices introduced in build 39.

## [0.3.10] - 2026-12-07

### Fixed

- A Claude login added as an ACP agent now offers the same model and thinking choices as Claude in New session and in its chat, and the thinking level you pick is applied. Its Agent mode menu no longer lists Bypass permissions; Full access stays in the Permissions menu.

## [0.3.9] - 2026-12-07

### Fixed

- Signing out of a profile removes it from Account, the subscription rail and New session. Signing back in restores it on refresh. Temporary read errors and missing quota leave the profile available.
- If the selected login signs out, an open draft keeps its text and asks you to choose a profile again. Queued starts recheck the selected login before sending.

## [0.3.8] - 2026-12-07

### Fixed

- While the board is visible, each subscription ring refreshes automatically every two minutes. Focus and wake check overdue readings. A slow or failed profile lets the other rings update as their results arrive.
- Chat questions keep their own answers, including a reply in flight when a chat reopens. Suggestions go through the composer.

### Changed

- Walkthrough checks, media and visual choices appear with the chat turn that produced them.

## [0.3.7] - 2026-12-05

### Changed

- Remaining quota lights from the left in the subscription popover and Account. Both show the exact percentage and reset time.
- Settings now keeps current usage and local activity history together in Account. The Current usage shortcut opens Account, and Manage this profile focuses the selected subscription.

## [0.3.6] - 2026-12-05

### Changed

- Select a Claude subscription ring, then **Manage this profile** to open that login in Account. The sign-out confirmation identifies the selected login and checks its identity before signing it out.
- Account and the subscription popover show quota remaining with a 20-dot meter, exact percentage and reset time.

## [0.3.5] - 2026-12-05

### Fixed

- Only predefined multi-step workflow runs automatically place diagrams on the board. Linked plans stay available through their orchestrator, and explicitly pinned widgets still work.
- The Idle Wizard npm release command shows its main recorded stages, including the two Discord notices, in one compact workflow card.

## [0.3.4] - 2026-12-05

### Changed

- The board rail shows a subscription ring for each connected account. Select a ring to see that account's usage.
- Project activity is grouped by request. Main actions such as publishing a release or running CI get their own cards. Supporting assignments stay in the request history, including after dispatch or retry.

## [0.3.3] - 2026-12-04

### Fixed

- Updating from an older checkout now installs missing build dependencies before packaging. Previously an update could fail when the workflow diagram needed a library the previous build did not use.

### Changed

- The selected provider appears as a small moon on the canvas agent globe. Reduce Motion keeps it still.

## [0.3.2] - 2026-12-04

### Fixed

- Pinned chat cards keep the original dot size on both regular and resized cards. The rounded tab sits closer to the corner and leaves the session indicator visible.

This update includes the workflow cards, per-login subscription details, orchestrator switching and Tidy improvements in [v0.3.1](https://github.com/DavStep/agent-canvas/releases/tag/v0.3.1).

## [0.3.1] - 2026-12-04

### Added

- Choose a worker's provider, model and effort for a single assignment. Switch between project orchestrator conversations and reopen saved conversations.
- Account shows the plan and available quota for each configured Claude or Codex login.

### Changed

- Workflow diagrams show each task and its recorded dependencies. Release and install use the same compact status chip as Update.
- Pinned chat cards use a rounded corner tab underneath the session indicator.

### Fixed

- Tidy and automatic placement use the available zone width for tasks, plan diagrams and handoffs.
- The board and project chat list show the model reported by the session when a provider's picker only says Default.

## [0.3.0] - 2026-12-04

### Added

- Create a mind board from a project's Files panel to connect text, local images and video.
- Inspect workflow steps, plan progress and worker handoffs on the project board.

### Changed

- The rail shows an available update with a descending dotted arrow. With Reduce Motion enabled, the arrow stays centered.

### Fixed

- A wheel pan that starts on the board continues when a live Run preview passes under the pointer.
- Account portraits sit centered in their tiles.

## [0.1.18] - 2026-12-04

### Added

- Mute or unmute a game in its Run preview toolbar.

### Changed

- Unread replies marked Unchecked have their own amber section in Sessions. Reading one moves it to Idle.

## [0.1.17] - 2026-12-04

### Added

- Agents can add interactive widgets to board notes and update them independently of the note text.
- Existing Process Reports show Finished and Stopped widgets from their saved counts. Full report opens the original text.
- Inspect failed queue starts and dismiss entries when it is safe to do so.

### Fixed

- Opening or collapsing a Process Report preserves its saved dimensions. The canvas lays out the compact card using the measured height.
- The Unchecked dot matches its amber label.

## [0.1.16] - 2026-12-04

### Added

- Reorder projects in the zone picker. The picker remembers your order without moving zones on the board.
- See account subscription usage in Settings and daily Process Reports.

### Changed

- Daily Process Reports use compact, width-adjustable board cards.
- Board pans stay responsive while a project preview and sessions are running.

### Fixed

- Live Run previews match the board card's rounded corners and can be resized directly from the corner. Preview menu rows appear together with keyboard focus.
- Compact infrastructure cards settle to **Idle** after you acknowledge their results.

## [0.1.15] - 2026-12-03

### Changed

- The corner globe has a lighter backdrop so nearby board labels read more clearly.
- Project Run previews have a compact toolbar and use the full card. Live previews move and clip with their cards when the board moves.
- Focusing or leaving a zone stays responsive on populated boards. Focused project actions sit beside the board view controls. Zones can grow sideways while keeping their orchestrator anchored.
- Account settings show provider portrait tiles and links to Claude billing and OpenAI credit grants. Select the organization that pays for your API usage to see its balance.

## [0.1.14] - 2026-12-03

### Fixed

- A chat stays **Interrupted** after its worker disappears, including after opening the chat or relaunching Agent Canvas. The board, Sessions sidebar, and chat agree on the status. The chat explains the interruption and offers **Continue**, and dependent work waits for confirmed completion.
- Older Codex turns that ended for an unknown reason show **Stopped** with **Continue**.

### Changed

- The GitHub README includes a short board demo and a direct download for Apple silicon Macs.

## [0.1.13] - 2026-12-02

### Removed

- Removed the **Open Sebas** board shortcut, its dialog, and saved-link handling.

## [0.1.12] - 2026-12-02

### Added

- **Open Sebas** beside the Globe opens your saved ChatGPT Dot link. You can preview and copy context from selected sessions before opening the chat.

### Changed

- The board breadcrumb and Sessions zone picker show each zone’s icon and color.

## [0.1.11] - 2026-12-02

### Added

- Choose **Continue with Codex** when a Claude worker hits a usage limit. Review the exact message, checkout, permissions, and waiting work before confirming. Waiting tasks follow the replacement once Codex accepts the handoff, and both chats link to each other.
- Run previews add device viewports, resize handles, and draggable board placement.

### Changed

- Session indicators animate when their state changes. The Dock shows active work ahead of unread completions, and the focused board and Sessions list use the same zone counts.
- Pin chats from their context menus. Pinned chats get an index tab while their status indicators stay in place. Finished infrastructure tasks fold after review, and **Arrange zones** leaves more room between zones.
- Dense answer tables can be browsed as swipeable rows in narrow chats.

### Fixed

- Long plan step labels stay inside the orchestrator card. Queued steps follow the chat they start, and install steps stay pending until the released version is running.
- Run can reuse an existing project listener or choose a free port. Attached previews stay visible when the target changes ports.

## [0.1.10] - 2026-12-02

### Added

- **Arrange zones**, beside Fit in All Zones, gathers scattered projects, gives priority to pinned chats and chats needing attention, and fits the result. Undo restores their previous positions.
- Focus the board and session list on one zone. Priority groups open directly to their chats, and completed board plans fold.
- Approval cards explain the proposed action, affected paths, permission scope and what each choice allows. Expand or copy the full command. Simultaneous requests share one card, advance individually and retain each decision in chat history.
- Send linked board notes to an orchestrator and see a dispatch receipt. The composer clears after sending and offers editable suggestions for the next message.

### Changed

- With 150 synthetic sessions, eight-chat streaming rose from 396,000 to 1.04 million chunks per second and a warm server poll fell from 14.0 to 6.3 ms. In headless Chromium, median opening time for a 600-message chat fell from 278 to 218 ms, composer key-to-paint from 120 to 96 ms, and a single-session board update from 103 to 82 ms.
- Idle board renderer CPU fell from 39.4% to 33.5% of one core. Zoom still took about 117 ms at p95. Final renderer memory after ten minutes rose from 895 to 926 MiB while JavaScript heap usage fell from 30.5 to 23.4 MiB.
- Zone headers and section dividers share the same hatched rule. Side panels, menus and popovers use quieter surfaces, and canvas dropdowns share keyboard navigation.

### Fixed

- The board breadcrumb clears the window controls when Sessions is collapsed. Long focused-zone names truncate before the counts.
- Session cards and the chat’s closing divider agree on Done and Delegated. The Sessions list and board header also agree on which chats need attention.
- Worker results return to the originating chat, and routing failures explain what happened.

## [0.1.9] - 2026-12-02

### Added

- In Diff, use **Add to review** to collect comments on lines across multiple files. Edit or remove drafts, then use **Send review** to send the worker one message. Drafts survive reopening, replies stay with their original lines, and **Send now** still sends an individual comment.

### Changed

- Removed decorative outlines from board cards and zones. Selection and keyboard focus keep their visible rings.

## [0.1.8] - 2026-12-02

### Changed

- The live board shows an All zones header with session counts and search. Zone headings use a hatched divider. The Sessions sidebar groups requests, working chats and finished chats, with activity beneath each title.
- Cards put the status plate, elapsed time and provider portrait above the title. Model and branch line up below it. Cards with subagents show their names, individual states and shared progress before the segmented footer.
- Glass edges on cards, zones and side panels are darker. Increase Contrast keeps the brighter edge.

### Fixed

- Compact infrastructure chips keep their pill shape on hover, keyboard focus and selection. Approvals and failed workflow steps with actions have room for their controls.

## [0.1.7] - 2026-12-02

### Added

- Open walkthrough images and recordings in a keyboard-accessible viewer. Use the arrow keys to move between items, zoom into images, and leave comments on an image region or a moment in a recording.
- The repository includes a standalone light and dark art-style preview and reusable micrographics components for dot heatmaps, glyphs, halftones, rules and orbit diagrams. The preview keeps the original globes, zone icons and usage rings.

### Fixed

- Walkthroughs show available evidence even when the manifest lists no media. Small or blank images appear last, recordings without a poster are labelled, and scrolling zooms more gently.
- A question left in a finished Claude or Codex answer now marks its card “Needs you · Question”, including after reopening the chat. The outcome badge stays visible, and replying clears the question.

## [0.1.6] - 2026-12-01

### Added

- Orchestrators can post a plan on their board card and in chat. Linked steps follow their worker chats and show the reported result.
- Build, verify, merge, push, release and install chats can appear as compact chips. Linked chips follow dependency order, show how many chats they are waiting on and open on click. Approval requests expand to full cards, and the card menu lets you choose the presentation.

### Changed

- Session states use matching 3-by-3 dot plates, with a distinct animation for each state. Counts roll when they change, and action icons animate briefly.
- The backend picker shows the same orange Clawd and purple Sebastian characters as the session cards, both in the list and on the selected button.

### Fixed

- The agent browser now reports the blocked destination when it stops a redirect before the original page finishes opening.

## [0.1.5] - 2026-12-01

### Changed

- Project orchestrators now name the chats they handed work to by title, with what each owns and how it ended, instead of listing chat ids. The chips under a delegated turn open each chat.
- Older idle chats collapse per zone, and dependency lines to a collapsed chat point at the fold.

### Fixed

- A session id in a chat reply now shows as that session's title in a chip that opens its chat. Collapsible `<details>` sections in replies fold as they should instead of showing their tags.

## [0.1.4] - 2026-12-01

### Added

- In the latest finished chat reply, pick a listed option, type an answer to a labelled question, or send a suggested follow-up. Each reply appears in the conversation where you sent it. Older answers keep their original Markdown.

### Fixed

- Requesting an update no longer marks the session outcome as installed while the updater is still waiting for chats to finish.

## [0.1.3] - 2026-12-01

### Fixed

- When an answer ends by asking you something, the chat's closing line now says "Asks you", like the session's card, instead of "Done". It takes the card's amber colour and question icon, and "Plan ready" takes the same amber.

## [0.1.2] - 2026-12-01

### Changed

- Documented how to confirm the installed version after a release chat finishes and the app reopens. This patch packages the same application features as v0.1.1, including the keyboard-accessible AG-UI charts, voice-stage widgets and zone ordering.

## [0.1.1] - 2026-12-01

### Changed

- Charts that count sessions or checks by state colour each slice, bar and column like the state dots beside them.
- A widget shown on the voice call's stage plays its arrival the first time it appears there.
- With Reduce Motion, a widget figure that changes fades its colour instead of staying still.

### Added

- Line and column charts can be read from the keyboard: focus a chart and use the arrow keys, Home and End. Screen readers also get each chart's values as a table.

### Fixed

- A chart that gains or loses a point no longer flickers back to its old values.

## [0.1.0] - 2026-12-01

### Changed

- The canvas agent's widgets are redrawn on one consistent design: calmer cards, aligned rows, state shown with a dot and a word, round chart scales, and long text that stays inside the card with the full words on hover.
- New widgets arrive with motion: blocks rise in order, lines draw, columns and bars grow, donuts sweep and figures count up. Widgets reopened from history appear complete, and Reduce Motion shows them complete at once.
- Live widgets change in place: figures count to new values and flash once, and rows slide to their new order.
- Voice call stage cards use the same design as the chat's widgets.

### Fixed

- Charts draw negative values below zero instead of as nothing.
- A Walkthrough's checks and the Tasks list show their full text again.

## [0.0.9] - 2026-12-01

### Changed

- The orchestrator card’s resting outline is slightly darker.
- Completed plans that end with a question now read “Plan ready.”

## [0.0.8] - 2026-12-01

### Changed

- The orchestrator’s rounded rim uses the darker neutral shell edge at rest. Hover, keyboard focus and selection retain their usual emphasis.
- Backend activity appears in up to three blinking squares on each neutral planet.
- Finished cards distinguish plans, blocked work and unchecked results.

## [0.0.7] - 2026-12-01

### Changed

- The orchestrator card uses the darker neutral side-panel tint in glass and solid modes.
- Answers and session cards show a short outcome, such as changed, planned, answered or blocked.

## [0.0.6] - 2026-12-01

### Changed

- The project orchestrator uses the same neutral card surface as working chats, with a larger heading above its activity log. Cards use a solid surface when Reduce Transparency is enabled.
- Delegated briefs open compactly. Chat prompts support Markdown lists and formatting.
- Each configured canvas backend keeps its own conversation, with a picker at the globe and indicators for active work.

## [0.0.5] - 2026-12-01

### Changed

- Zones put chats needing a decision first, followed by working chats and pins. Linked chats stay together, sharing a row when they fit. Recent conversations follow in message order.
- Idle chats fold into Earlier after eight hours by default. A longer folding interval leaves older idle chats in their own section. Existing zones update when the board opens.
- The corner globe has a solid shaded surface behind its dots.

## [0.0.4] - 2026-12-01

### Changed

- Existing and new zones now open with Priority and Recent conversations sections. Pinned chats and chats needing a decision come first, along with their dependencies. Remaining conversations follow the latest message from the owner.
- Grouped chats keep their saved sizes and flow around notes and previews. The zone menu restores manual positions, and dropping a card at a specific position also switches that zone to manual layout.
- Request moons orbit the corner planet, pause for pointer or keyboard interaction, and group overflow requests.
- The project Run header uses a single play icon with a running indicator.

## [0.0.3] - 2026-12-01

### Changed

- The Paper note appearance is now black card stock with chalk-white ink, so paper notes and open threads sit darkly on the board. A faint rim keeps them apart from the canvas, and coloured notes keep their tint.

## [0.0.2] - 2026-12-01

### Changed

- Every side panel now matches the chat panel: the project files and Git, an open file, docked previews and the activity log float a little in from the window edge on the same smoked glass, with the same corners and header. Files, diffs, terminals and pages keep a solid background inside the glass for easy reading. Reduce Transparency and high-contrast modes use a solid panel.
- Side panels slide in from their own side and back out the same way, with the chat panel's timing. Pressing again mid-slide turns a panel around, and Reduce Motion uses a short fade. The old flying and dropping open animations are gone.
- Panels on the left now float over the board instead of pushing it aside, so the board stays still when they open. Fit and the canvas agent's globe make room for them.

### Fixed

- The chat panel no longer jumps sideways as it starts to close.
- A provider portrait no longer stops between two poses when the pointer leaves it mid-turn.

## [0.0.1] - 2026-12-01

### Added

- A daily Process reports note compares the last two weeks of coordination costs, assignment counts and wait times. Reports expire after 14 days. Editing or duplicating a report keeps a copy.
- GitHub Releases now carry the same notes as this changelog. Publication checks the author and committer of each new commit for a GitHub noreply address.

### Changed

- The app starts a new version series. Every install advances the version and build number. The Update popover and macOS installer recognize legacy builds as older.
- Changing a running chat’s permissions now applies the change where the provider supports it. The menu shows when a change takes effect on the next turn.
- The chat dock slides in from the right. Only the planet that opened it fades, and the transition respects Reduce Motion.

### Fixed

- Repeated assignment requests reuse the original result. Retrying a cancelled or failed assignment reports its status, and adding instructions to a queued brief preserves its existing contents.
- Sessions stay in their project when a shell enters its internal knowledge folder. Existing stray zones are cleaned up when the board loads.
- Request globes rotate together and open the original message without moving the corner planet.

## [0.0.0] - 2026-12-01

Baseline at the final legacy release, v0.2.43. It already includes project Run targets with a zoom-independent picker, side-by-side text and pictures in notes, rotating orchestrator globes and the Sessions sidebar curve fix.
