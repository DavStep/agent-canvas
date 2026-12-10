# The browser agent

Sessions the app starts get a browser of their own and a way to verify Agent canvas itself: a set
of tools (an MCP server named `canvas_browser`) that open a page, click, type, press keys, wait,
read the page, take screenshots and record video. The owner watches the session's browser live in
the chat's preview ("Agent browser" tab) and can stop it. What the tools save shows in the
session's Walkthrough with no file copied by the agent.

The code is in `server/browser/` (everything but Electron), `electron/browser.ts` (the main
process's wiring), `shared/browser.ts` (what the page is told) and `web/src/browser/` (the live
view).

## One driver, two targets

Playwright (`playwright-core`, Apache-2.0, pinned to an exact version) drives both targets and
makes the recordings. The preview pane mirrors what the agent's page shows; it never is the page.

| Target | What it is | Why |
|---|---|---|
| `page` | A page in the agent's own headless Chromium: one shared browser process, one new context per session (an empty, in-memory profile that is gone when it closes). | The app's own Browser tab is the owner's (their typed addresses, their session). A separate headless browser has no profile to leak, can be recorded frame by frame, and gives every action a locator and an accessibility snapshot. |
| `app` | The window of a separate Agent canvas instance this app started (Playwright's Electron support), for "verify in the installed app". | Same tools, same recording, same live view; nothing new for an agent to learn. |

The live view is a picture: main sends JPEG frames (at most about nine a second, and only for a
session whose Agent browser tab is showing) and a small state object (`BrowserView`: phase,
address, title, the last action with where it happened as fractions of the picture, recording,
download progress, the question the owner is being asked). The page draws the frames in an `<img>`
and the action marks as its own elements. No frame, webview or script of the driven page ever
reaches the app's renderer.

Why not drive the preview pane's own webview: it shares the owner's Browser tab, its recording
would need a second mechanism, and a page the agent drives would then run inside the app's window.
The mirrored picture gives the owner the same view with none of that.

## The tools

Server `canvas_browser`; Claude Code's ids are `mcp__canvas_browser__<tool>`. Every tool that acts
on a page takes an optional `target` (`"page"` or `"app"`; the one opened last when left out), and
names an element by `ref` (from `browser_read`'s snapshot), a CSS `selector`, or the `text` it shows.

| Tool | Parameters | Does |
|---|---|---|
| `browser_open` | `url` | Opens an address in the session's browser (starts it on first use). Only http and https. |
| `browser_click` | `ref` \| `selector` \| `text`, `button?`, `double?`, `target?` | Clicks an element. |
| `browser_type` | `ref` \| `selector` \| `text`, `value`, `append?`, `submit?`, `target?` | Fills a field (or types after what is there); `submit` presses Enter. |
| `browser_press` | `key`, element?, `target?` | Presses a key or chord (`Enter`, `Meta+K`). |
| `browser_wait` | `text?`, `selector?`, `gone?`, `url?`, `ms?`, `timeout?`, `target?` | Waits for text or an element to appear or go, the address to contain something, a fixed time, or the load. |
| `browser_read` | `mode?` (`snapshot`, `text`, `console`), `selector?`, `target?` | The page as an accessibility snapshot with element refs, as visible text, or its console errors and warnings. |
| `browser_screenshot` | `name?`, `caption?`, `fullPage?`, element?, `target?` | Saves a PNG in the session's artifacts folder. |
| `browser_record` | `action` (`start`, `stop`), `name?`, `caption?`, `target?` | Records a WebM with the pointer and each action marked, into the artifacts folder. |
| `browser_evaluate` | `script`, `target?` | Runs JavaScript inside the driven page and returns its result as JSON. |
| `browser_upload` | element, `files[]`, `target?` | Sets a file input's files. |
| `browser_resize` | `width`, `height`, `target?` | A new size: a page's viewport (1280 × 800 to begin with) or the launched app's window (1440 × 900; no smaller than 1100 × 700). |
| `browser_close` | | Closes the session's browser; its profile is gone. |
| `browser_walkthrough` | `title?`, `summary?`, `version?`, `checks?` | Writes or updates the session's `walkthrough.json` with a summary, pass/fail checks and every screenshot and recording saved so far, with their captions. |
| `app_launch` | `build?` (`installed`, `packaged`, `dev`), `checkout?`, `fixture?` | Starts a separate demo instance of Agent canvas and reports its version; then drive it with the `browser_*` tools on target `app`. |
| `app_close` | | Ends the instance `app_launch` started and removes its throwaway profile. |
| `app_verify` | `build?`, `checkout?`, `fixture?`, `open?`, `record?`, `caption?` | One call: launch, report the version, wait for the canvas, optionally open a card, screenshot (and record), write the result into the walkthrough, end the instance. |

These names are stable: other parts (the "Ship a UI change" workflow) call `app_verify` by name.

### How each provider gets them

- **Claude**: in-process, through the Agent SDK's MCP server (`ClaudeEngineOptions.sessionTools`),
  as the canvas agent gets its tools. All are pre-allowed except `browser_evaluate`.
- **Codex**: a per-thread `mcp_servers.canvas_browser` entry in the thread's config.
- **ACP agents**: `mcpServers` on `session/new` and `session/load`, for agents that take stdio servers.

For Codex and ACP the stdio command is `/usr/bin/nc -U <socket>`: a pipe to a Unix socket the app
listens on, one per session, in an owner-only folder under the temp folder. The socket's path is
the session's identity, so nothing is bundled to run as a server and no token is on a command line.
The MCP conversation (JSON-RPC, a message per line) is answered in the app (`server/browser/mcp.ts`).
The app's own coordinators (the canvas agent, project orchestrators) are not offered the tools.

The engines take a list of app servers, not just this one: `combineOffers` (`server/browser/offer.ts`)
joins the offers, today `canvas_browser` and `canvas_design`, and each session gets every server on
its own (an in-process server each for Claude, a config key each for Codex, an `mcpServers` entry
each for ACP). Another server reuses the socket plumbing through `McpSocketHub` and `mcpToolList`.

`node --import tsx scripts/probe-browser-tools.ts` runs one real Codex turn and one real Claude
turn that open a fixture page through the tools.

## Safety

The session's level (docs/safety.md) decides what its browser may do. A session with no saved level
is treated as Auto. The gate is pure (`server/browser/gate.ts`): its answers come from the level,
the address and what the owner allowed, never from anything a page says.

| | Strict | Auto | Turbo |
|---|---|---|---|
| localhost, `*.localhost`, 127.0.0.0/8, `::1` | opens | opens | opens |
| Another site, by `browser_open` | the owner is asked every time (no "always") | opens when the session's task names the host (the prompts the owner sent) or the owner allowed it "always" for this session; otherwise the owner is asked | opens |
| A navigation the page itself starts (a link, a script) to an address `browser_open` would ask about | stopped, reported to the agent | stopped, reported | goes through |
| A redirect that leaves the allowed site | the page is taken off it (blank), reported | same, unless the owner approved that navigation or the task names its start | followed |
| `browser_evaluate` under Claude Code | Claude Code's own prompt, by the session's permission mode (the tool is not pre-allowed) | same | same |
| `browser_evaluate` under Codex or an ACP agent | the owner is asked every time | asked once per origin ("always" for this session) | runs |
| `app_launch` / `app_verify`, installed app | runs | runs | runs |
| `app_launch` / `app_verify`, `dev` or `packaged` build | the owner is asked | runs | runs |

At every level:

- **An empty profile.** Chromium is started headless from the pinned program with no channel, no
  user data folder and no attaching to a running browser, with `--use-mock-keychain` and
  `--password-store=basic`. Each session gets a new context with no stored state and no
  permissions. The owner's Chrome and Safari profiles, cookies, saved passwords and keychain are
  never read.
- **Page content is untrusted data.** Everything read from a page (text, snapshot, console, a
  script's result, a dialog's words) is returned inside
  `<page-content source="…">…</page-content>` followed by a line saying so; a page cannot close
  the block. The tool never acts on what a page says: a page's question (`confirm`, `prompt`) is
  declined, and a failure is reported in the tool's own words, without Playwright's call log.
- **Asking is the owner's.** A question is an approval card in the session's chat (the card shows
  "Needs you"); the engine's `askOwner` puts it there. A page can never cause one.
- **Downloads** go to `.browser-downloads/` inside the session's artifacts folder (hidden, so never
  shown as evidence) and are removed after a day. **Uploads** come only from the session's working
  folder or its artifacts folder, by real path.
- **Only http and https**, and no address with a user name or password in it.
- **What is gated is where the page goes** (its top-level address, a new tab included). A local
  page's own requests (scripts, images, frames from a CDN) are the page's, as in any browser.
- **Launching a build** runs that checkout's code, so `dev` and `packaged` builds start only from
  the session's own folder (the checkout must be it, contain it or sit inside it).
- **Stop** is the owner's: it closes the session's browser and any instance it launched (a running
  recording is kept) and refuses the session's browser calls until the owner presses "Let the
  agent use it again".

## Verifying in the installed app

`app_launch` and `app_verify` start `/Applications/Agent canvas.app` (or a build in the session's
checkout) as a **new process**: always `--demo` (invented sessions, a throwaway profile under the
temp folder, no real Claude or Codex), hidden (`AGENT_CANVAS_HIDDEN=1`: no window, no focus), with
`AGENT_CANVAS_HOME`, `CLAUDE_HOME` and `CODEX_HOME` pointed at a scratch folder and only the plain
environment variables passed on. The instance is ended at once if its data folder is not a
throwaway one. There is no attach, no pid and no port to connect to: the tool can only start a
program and later end that same child, so the owner's running app cannot be reached, clicked,
quit or changed. The instance and its scratch folders are removed on `app_close`, at the end of
`app_verify`, on Stop, after ten idle minutes and when the app quits.

It reports the version the instance says it is (for a `dev` build, its checkout's `package.json`).

Fixtures (`fixture`):

| Name | Shows |
|---|---|
| `default` | Sessions working, one waiting on a permission ("Needs you"), one finished with a long answer, a plan, tasks, a diff and a walkthrough (`demo-purchases`), idle ones, a Codex chat. |
| `large` | Many sessions across zones, with interrupted ones. |
| `turns` | Cards following scripted turns: working, waiting on an approval, finished with screenshots "To look at". |
| `artifacts` | Every session with a plan, a task list and a changed file. |
| `update` | The demo canvas with "Update ready". |

## Evidence

Screenshots and recordings are saved as `<artifacts>/<session id>/browser/<name>.png|.webm`
(docs: AGENTS.md "Artifacts"), in app data, never in a repository: recordings can show private
things. The app reads the folder again after each save, so they show on the session's card and in
its Walkthrough by themselves. Captions are kept beside them and written into `walkthrough.json`
by `browser_walkthrough` (and by `app_verify`, with the version and a pass/fail check), which
updates an existing walkthrough instead of replacing it. This uses Part 1's manifest format and
readers (`server/artifacts/manifest.ts`) and changes none of its code.

## Chromium

Chromium is not in the repository or the app bundle. On the first `browser_open` the app downloads
Chromium's headless shell, and on the first recording Playwright's ffmpeg, as the local voices are
fetched (docs/voices.md): pinned, checked against a SHA-256 before anything is unpacked or run, and
deleted on a mismatch (`server/browser/install.ts`). The owner sees the progress in the Agent
browser tab; the agent is told to call again while it runs.

| | Download | On disk | Licence |
|---|---|---|---|
| Chromium headless shell 159.0.8154.6 (revision 1255), Apple silicon | 106 MB | about 206 MB | BSD-3-Clause and its bundled notices |
| ffmpeg (revision 1013), Apple silicon | 1.4 MB | about 3 MB | LGPL-2.1; run as a separate program, never linked |

They live in `~/Library/Application Support/Agent canvas/browser/` (delete the folder to remove
them; the next use downloads again). The files come from Playwright's CDN, which sends Chrome for
Testing builds on to Google's storage; the checksum, not the host, is what is trusted. The catalog
is pinned to the `playwright-core` version in `package.json` (an exact version; a test checks that
its `browsers.json` still names the same revisions), so updating one means updating the other and
the checksums. Intel Macs have pinned builds too (their checksums were computed, not exercised).
`playwright-core` itself adds about 14 MB to the app.

The demo downloads nothing unless a test names a folder (`AGENT_CANVAS_BROWSER_DIR`).

## Tests

- `server/browser/*.test.ts`: the gate per level, the launch spec and the throwaway-profile check,
  the installer (checksum, size, host, interrupted installs), the MCP server over a socket and
  through `nc`, the tools' shapes, the walkthrough write-out read back through Part 1's store, and
  the desk. The cases that start the real Chromium (profile isolation, stopped navigations and
  redirects, recordings, uploads, Stop) run when the tests' copy of the browser is present
  (`~/Library/Caches/agent-canvas-tests/browser`, or `AGENT_CANVAS_BROWSER_DIR`) and are skipped
  otherwise.
- `e2e/browser.spec.ts` (the built app's demo): a session's tools over the real socket drive a
  local fixture page, the live view and Stop, the recording in the Walkthrough, and `app_verify` /
  `app_launch` starting the dev build as a separate instance. Its first run downloads the browser
  into the tests' folder through the app's own installer.
