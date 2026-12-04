# Agent-driven UI: AG-UI, generative widgets, predictive previews

The canvas agent can see and change what is on screen while it talks: it opens and sizes panels,
glides and filters the board, lights things, and answers with live widgets in its chat and on the
stage. While the owner types (or speaks), the app guesses what they are after and previews it,
ghosted, before anything is sent. This page is the design; the code lives in `shared/agui/`,
`server/agui/` and `web/src/agui/`.

The idea comes from Snek's voicestage (see NOTICE): a stage of cards that fetch their own facts,
a voice that points at what it talks about, and a UI the agent drives rather than one it describes.
The wire format is the open [AG-UI protocol](https://docs.ag-ui.com) (`@ag-ui/core` 1.0.5, protocol
1.0), so the stream could feed any AG-UI client.

Native Claude and Codex sessions are untouched. Everything here is about the canvas agent.

## Architecture

```
 canvas agent (Claude Agent SDK / Codex)          main process                        page
 ─────────────────────────────────────           ────────────                        ────
  MCP tool call ──► canvas MCP server ──► tool handler ──► AguiHub ──► IPC agui:event ──► AguiClient
  (open_panel,                            (validates,       │  STATE_DELTA, CUSTOM          │  applies the patch
   render_widget,                          zod)             │                               ▼
   point_at, ...)                                           │                         UiController (App)
                                                            │                         enacts it: opens the
  engine ChatUpdates ─► ChatHub.push ─► chatToAgui ─────────┤ RUN_*, TEXT_MESSAGE_*,   panel, glides, lights,
                                                            │ TOOL_CALL_*               puts up the widget
                                                            │                               │
                                       mirror of UiState ◄──┴──── agui:report (JSON patch) ◄┘ what is on screen
                                       (read_ui answers from it)                            now, owner's or agent's
```

- **AguiHub** (`server/agui/hub.ts`) owns the event stream. Every event is an AG-UI event object
  (`EventType` from `@ag-ui/core`) sent to the window on `agui:event`. It keeps a mirror of the
  page's `UiState`, and it can ask the page to do something and wait for the answer (`request`,
  the same pattern as the voice stage's tools, with a timeout).
- **chatToAgui** (`server/agui/chatToAgui.ts`) turns the canvas agent's chat updates into the
  run and message events: a turn starting is `RUN_STARTED`, a reply streaming is
  `TEXT_MESSAGE_START/CONTENT/END`, a tool call is `TOOL_CALL_START/ARGS/END` then
  `TOOL_CALL_RESULT`, the turn ending is `RUN_FINISHED` (or `RUN_ERROR`). The chat panel itself
  still draws from its chat items, as every chat does; the AG-UI client keeps the runs, so the
  call layer, the predictor and the widgets can follow a run without knowing the engine.
- **UiState** (`shared/agui/uiState.ts`) is the shared state: one JSON document describing what is
  on screen. The page owns the truth (it is what the owner sees); the agent changes it with
  `STATE_DELTA` patches (RFC 6902), the page enacts them, then reports the result back as a patch
  (`agui:report`), so the mirror the agent reads is always what is really shown.
- **UiController** (`web/src/agui/UiController.tsx`) binds UiState to the app: it derives the state
  from the app's own React state each render, reports changes, and enacts agent patches through
  the same calls a click makes (`go(id)`, the canvas's view requests, the stage store).

### UiState

```ts
{
  v: 1,
  open: { session: string | null },             // the chat open in the panel (the agent's is "agent")
  panels: {
    agent:    { open, view: 'panel' | 'full', width: number | null },
    session:  { open, view, width },
    stage:    { open },                          // open while it holds cards
    activity: { open },                          // the activity log
    settings: { open, section: string | null },
    explorer: { zone: string | null },
    preview:  { session: string | null },
  },
  stage: { cards: [{ id, kind, ref, pinned, widget? }], lit: string | null },
  board: {
    focus: { kind, id, seq } | null,             // where the view last glided
    lit: string[],                               // target keys lit ("session:abc", "zone:folder:x")
    filter: { state, zone, query } | null,       // cards outside the filter dim
  },
  widgets: { [id]: Widget },                     // the agent's generative widgets, by id
  ghost: Ghost | null,                           // a predictive preview; never real state
}
```

Patches only touch known paths (a whitelist in `uiState.ts`); `__proto__`, `constructor` and
unknown roots are refused. The page never runs anything from the state; it only draws it.

### Existing tools, mapped

Every canvas tool call appears in the stream as `TOOL_CALL_*`. The ones that change what is on
screen also produce the state change they caused, so a client sees the effect, not just the call:

| Tool | UI effect (STATE_DELTA / CUSTOM) |
|---|---|
| `open_session` | `/open/session`, `/panels/session/open` |
| `point_at` | `/board/lit`, `/board/focus` |
| `show_card`, `pin_card`, `clear_stage` | `/stage/cards`, `/panels/stage/open` |
| `create_note`, `update_note`, `add_image` | `/board/lit` (the new item flashes), CUSTOM `board.changed` |
| `create_zone`, `move_session`, `hide_zone`, `show_zone` | `/board/focus` to the zone, CUSTOM `board.changed` |
| `render_widget` | `/widgets/<id>`, and on the stage `/stage/cards` |
| `open_panel`, `close_panel`, `navigate_board`, `filter_board`, `light` | their paths below |

New UI tools (all safe, read-only for the data: they change only the view):

- `read_ui`: what is on screen now, from the mirror.
- `open_panel {panel, id?, section?, size?}` / `close_panel {panel}`: the agent panel, a session's
  chat, the stage, the activity log, Settings (a section), a zone's file explorer, a preview.
  `size` is `narrow | medium | wide | full`.
- `navigate_board {to?, zoom?}`: glide to a session, zone, note or image, or `fit` the whole board.
- `filter_board {state?, zone?, query?}` (empty to clear): cards outside the filter dim, nothing moves.
- `light {items}`: light several things at once (point_at lights one and glides).
- `render_widget {title?, blocks, place}`: a generative widget in the chat, on the stage, or both.

The stage now works outside calls too: the agent panel can put cards up, and they stay until
cleared, as pinned cards already did after a call.

## Generative widgets

How a widget looks and moves (the kit: shell, rows, figures, charts, their motion, the stage
cards that share it, the gallery at `npm run widgets`) is in [the widget kit](widget-kit.md); this
section is what the agent may send.

A widget is a card of one or more typed blocks (`shared/widgets/schema.ts`, zod). The agent sends
JSON; main validates it before anything reaches the page and answers a bad one with the zod
issues, so the model fixes it. The page draws only known block types from the catalogue; an
unknown or invalid block draws as its text fallback (its title and a line saying it could not be
shown). Markdown in a block goes through the chat's own sanitising renderer; no HTML, no URLs
other than the app's own board pictures, no code.

Blocks either **bind** to the app's live data (and redraw as it changes) or carry **literal** data:

| Block | Binds to | Literal |
|---|---|---|
| `session`, `zone`, `usage`, `threads` | the existing stage cards' facts (`stageFacts.ts`) | |
| `status` (status list) | `sessions: { state?, zone?, query? }`, live | `items: [{label, detail, tone, session?}]` |
| `table` | | `columns`, `rows` (50 × 8 at most) |
| `chart` (`line`, `column`, `bar`, `donut`) | `usage` by day | `items` (each may carry a state `tone`) or `categories` + `series` |
| `files` (diff/file list) | | `files: [{path, added, removed}]`, optional `diff` (unified) |
| `gallery` | board images by item id | |
| `timeline` (progress of a run) | `session`: the run's steps from its chat, live | `steps: [{label, status}]`, `progress` |
| `stats` | | `items: [{label, value, detail?, tone?}]` |
| `actions` (buttons) | | `items: [{label, action, confirm?}]` |
| `text` | | `markdown` |

Charts are drawn by the kit (`web/src/widgets/blocks/chart.tsx`): round gridline steps with the
values in their own gutter, top-rounded columns, a 2px line with a last-point dot, a donut with a
legend, the shared chart palette, in dark and light. See [the widget kit](widget-kit.md).

**Actions** are the only blocks that do something. An action is one of: `open_session`,
`point_at`, `open_panel`, `navigate_board`, `ask` (sends a message to the agent as the owner), or
`tool` (a canvas tool by name). A tool that changes things (`safe: false` in `server/agent/tools.ts`)
always asks for a second click on a Confirm that names what it will do (`describeWrite`), then runs
through the same path the realtime voice uses, with `confirmed` set by that click: the owner's
consent gate is the click, never the model.

## Predictive UI

`web/src/agui/predict.ts` reads the composer's text (debounced 160 ms) or the call's live
transcript and returns a **ghost**: what to light, where to glide, a stage card to preview, and
inline suggestions. Rules, first match wins, a zone name narrows any of them:

| Typed | Ghost |
|---|---|
| `open …`, `show me …`, `go to …` | up to 3 matching sessions or zones as chips under the composer; the best one lit |
| cut off, interrupted, stopped, limit, crashed | interrupted sessions lit; a status card of them on the stage |
| needs me, waiting, approve, blocked | sessions that need the owner lit; their status card |
| usage, cost, tokens, spend, budget | the usage card (today / week / month from the words) |
| working, running, busy | working sessions lit |
| a zone or project name | the view glides to that zone |

When no rule matches, a sentence of four words or more has paused for a second, and the owner
turned on the director model (Settings → Voice), one Haiku call picks the session or zone meant
(the voice director's own path); at most one call in flight and one per three seconds.

Ghosts are previews: a dashed, translucent stage card marked "Preview", a soft outline on lit
cards, a glide that goes back where it was when the text is cleared or Esc is pressed. They
change nothing: no layout op, no tool, no message. Each keystroke replaces the ghost; sending
clears it, and the agent's own answer takes over. In speech, the ghost follows the partial
transcript and clears when the utterance ends. Nothing moves the layout: lit outlines and the
stage card animate in place (`--t-ghost` in `theme.css`), and reduced motion keeps them still.

## Panels and navigation

Panels open, focus, resize and fill through `open_panel` with the app's own transitions
(`motion.css`, `docs/motion.md`): the agent panel and a session's chat slide in as when clicked,
a resize eases the width (`--t-panel-resize`), the stage cards enter as they already do. The
board glides with the canvas's own travel, filters dim cards with a fade, and lights are the
stage's glow. On a voice call the same tools run from the realtime voice (mirrored, as every
canvas tool is) and from the agent in speech mode.

## Security

- Declarative only: the page draws widget types it knows; no HTML, scripts or styles from the
  agent; text goes through the chat's sanitising Markdown.
- State patches touch whitelisted paths only.
- Every state-changing action keeps its gate: tools that change things follow the chat's
  permission mode, wait for a spoken yes on a call (the voice write gate), and need the owner's
  Confirm click from a widget button.
- Prediction never acts; it previews.

## Testing

- Unit: the patch applier, the chat → AG-UI translator, widget validation and fallbacks, every
  prediction rule, the UI tool handlers over a fake hub.
- e2e (`e2e/agui.spec.ts`, the demo): an answer with live widgets; the UI previewing while a
  question is typed, before send; a scripted call that opens and arranges panels.

### Widgets on ordinary notes and Process reports

The canvas agent can pass the same `{title?, blocks}` content to `create_note` or `update_note`.
Either tool can also copy an existing `w-` id returned by `render_widget`. `list_notes` returns the saved content. Updating the widget leaves the editable text and pictures in place.
Passing `widget: null` clears it. As with other canvas tools, the call and result travel in the
AG-UI stream. The note owns its validated blocks in the layout, so it survives chat widget
eviction and offline reload. Its buttons use the same widget actions and confirmation flow.

New Process reports save literal request counts for the recorded reporting window. Older published
notes display the counts already present in their saved summary when read. This projection creates
no new note or quota snapshot and leaves the publisher's expiry receipt intact.
