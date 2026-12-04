# Widget kit: our own library for what the canvas agent shows

Date: 2026-12-01. Status: design, awaiting the owner's approval.

## Why

The canvas agent can already show widgets (`render_widget`, docs/agui.md): a card of typed blocks
drawn by `web/src/agui/Widget.tsx`. The owner's verdict on the headless contact sheet of all of
them: it "looks extremely messy and needs a lot of polishing", it "needs more components", and
those components "should be dynamic, animated as well". Asked whether an existing library fits, we
researched both kinds there are (agent-UI specs: Google's A2UI, Vercel's json-render, OpenUI; and
visual kits: Tremor, shadcn charts, Magic UI) and the owner chose **option B: our own library,
built on the app's design system**, taking ideas from both.

What "messy" is, seen on the sheet: mono and sans text mixed in one row; chart colours that carry
no meaning (purple everywhere, the focus colour used for data); the session, zone, usage and
threads cards drawn by the stage's CSS and looking unlike the rest; no shared header, footer,
spacing rhythm, empty or loading state; buttons and labels in four different weights. And nothing
moves: a number that changes just swaps, a chart appears complete, a row that changes place jumps.

## Goals

1. **One finished look.** Every widget is built from the same few primitives (shell, row, dot,
   badge, number, tooltip, spark), on the tokens in `web/src/theme.css`, so any two widgets sit
   together like parts of one app.
2. **More components**, chosen for what this owner asks an agent about: how much, how far along,
   what changed, what failed, what is next.
3. **Alive.** Charts draw in, numbers count to their new value, bars and rings fill, rows arrive in
   order and slide when they reorder, a changed value flashes once. Values bound to the app update
   in place; the agent can change a widget it showed without drawing a new one.
4. **Layout.** A widget can arrange its blocks in columns, tabs, folding sections and a carousel.
5. **A gallery** to design and test the kit with sample data, in a plain browser, so the look can
   be judged and screenshotted without the app or the owner's data.
6. **Nothing breaks.** Every widget already saved (`agent-widgets.json`) and every block the
   artifacts viewer draws (`BlockView`) still draws, looking new.

## Non-goals

- Forms and text inputs. Choosing an option or a follow-up sends a visible message as the owner;
  typed answers come later, once there is a design for how the agent receives them safely.
- Adopting A2UI's wire format or catalogue negotiation (option C, not chosen). One in-app agent.
- A general component library for the rest of the app. The kit serves widgets; other surfaces may
  borrow its primitives later.
- Fixing the chat Markdown's list numbering (a separate bug the owner saw; separate change).

## Anti-goals (it would fail even if it worked)

- **Decoration.** No meteors, beams, shimmer on text, confetti, glow loops. A loop runs only for
  something still going (docs/motion.md rule 2). Vercel's rule fits: default to stillness.
- **A second design system.** No Tailwind, Framer Motion, Recharts or any kit's CSS. Colours, type
  and timing come from `theme.css`; motion lives in `motion.css`.
- **Jank.** Widgets animating in a long chat must not cost the board its smoothness.
- **A wider trust surface.** No agent code, HTML, CSS, URLs to load, or way around Confirm.
- **Side stripes**, ever (AGENTS.md).

## Constraints

- React 19, plain CSS, hand-written SVG; zod schemas in `shared/` checked in main before a widget
  is stored, and per block on the page.
- Motion: `docs/motion.md` rules; tokens in `theme.css`; rules in `motion.css` inside the
  `prefers-reduced-motion: no-preference` query; the Quiet block for `.app.is-stale`.
- Colour jobs (motion.md rule 10, AGENTS.md "Color accents"): amber needs you, green live/done,
  calm red interrupted/failed, the highlight purple is focus and selection only, never data. Series
  use `--chart-1…6` in order at full strength for the dot, line and legend; lighter tints only for
  fills.
- Licences: ideas from all researched projects; code only from MIT/Apache ones with notice
  (Tremor, shadcn, Magic UI, Motion Primitives, A2UI, json-render, OpenUI). Nothing from React Bits
  or Aceternity. In practice everything is written fresh for our stack.
- Public repo: the gallery and tests use invented data only.

## Approaches (the owner picked B)

- **A. Polish in place.** Restyle the 13 blocks, add motion and about 8 block types. Fastest,
  breaks nothing, but no layout and nothing to pick; the mess would return with the next block.
- **B. Our own library (chosen).** Primitives, then components on them, then layout containers,
  live binding and in-place updates, and a gallery page. Fixes the mess at its root and grows.
- **C. Adopt A2UI.** Our renderer for Google's format. Interoperable, but wordy for the agent
  (flat id-referenced components), negotiation the app does not need, and the look still ours.

## Design

### Where it lives

| Piece | Path |
|---|---|
| Schema (block and widget types, limits, `parseWidget`, `applyWidgetPatch`) | `shared/widgets/schema.ts`; `shared/agui/widgets.ts` re-exports it so existing imports keep working |
| Primitives | `web/src/widgets/kit/` (Shell, Row, Dot, Badge, Num, Delta, Spark, Tooltip, Icon, Empty, useTween, useFlip, useArrival) |
| Components, one file per family | `web/src/widgets/blocks/` (data, charts, content, people-facing actions, layout) |
| Renderer (`WidgetCard`, `BlockView`, `ChatWidget`) | `web/src/widgets/Widget.tsx`; `web/src/agui/Widget.tsx` re-exports |
| Styles | `web/src/widgets/widgets.css` (replaces `agui/agui.css`'s widget part); motion in `web/src/motion.css` under "Widgets"; new tokens in `theme.css` |
| Sample data | `web/src/widgets/fixtures.ts` (invented sessions, zone, usage, widgets: one per component and state) |
| Gallery | `web/widgets.html` + `web/src/widgets/gallery.tsx` (its "Change values" in `galleryData.ts`), served by Vite in dev (`npm run widgets`), not in the app build |
| Agent side | `server/agui/uiTools.ts` (`render_widget` description, new `update_widget`), `server/agent/prompt.ts` ("Showing, not telling") |

### Look: the rules every component follows

- **Shell anatomy.** Header: optional icon (fixed set), title (14/20, 500), optional subtitle
  (12/16 muted), and at the right a live mark (a small, still green dot and "Live"; a
  bound widget changes in place, and the changed figures flash) or "as of 12:04" in muted mono. Body: blocks separated
  by 12px (14 on the stage). Optional footer: one muted line, for a trend sentence or source.
  Radius `--radius-card`, surface `--panel`, 1px `--card-border`, `--card-shadow`; on the stage the
  shell is transparent (the stage card is the shell).
- **Type.** Four sizes only: 11/14 caption (tick labels, badges), 12/16 label (muted, 500), 13/18
  body, 14/20 title; plus metric 24/28 (chat) or 28/34 (stage), weight 600. Inter for all words and
  numbers, with `tabular-nums` and `Intl.NumberFormat`; Geist Mono only for ids, paths, branches,
  times and code. Right-align numeric columns; peers share precision.
- **Colour.** A series that stands for a zone or project takes that zone's own hue
  (`ZoneLayout.hueIndex` → `--chart-n`), so a project reads the same colour on the board and in a
  widget. Other series take the palette in the kit's order, which starts away from purple:
  `--chart-5` (blue), `--chart-2`, `--chart-3`, `--chart-4`, `--chart-6`, `--chart-1`; so a
  single-series chart is blue, not the focus purple. The same hue at full strength for a series'
  mark, dot and legend; fills are tints (area gradient 32% → 0, bar hover +8% lightness). State: dot
  plus word, from the semantic inks; "working" is the live green breathing, not purple. A chart
  item that counts things by state carries a `tone` and takes that state's ink in its slice, bar or
  column and its legend swatch, the same as the dots beside it (`toneColor` in `kit/colors.ts`).
  Neutral otherwise. The highlight never paints data.
- **Charts, read without a pointer.** A line or column chart takes focus: focus shows the first
  point's tooltip, the arrow keys move a point at a time, Home and End jump, Escape hides it; the
  tooltip is the chart's description while shown. Each also carries its data as a visually hidden
  table for screen readers. Bars and donuts already write every value in their legend.
- **Charts.** Horizontal hairline grid (`--card-border` at 50%), no axis lines or ticks, tick
  labels 11px muted, bars from zero, 2px round lines with a 4px end dot ringed in the surface
  colour, unfocused series dim to 30% on hover, direct labels where they fit, else a legend of 8px
  rounded swatches. Tooltip: 8px radius, 1px border, shadow, 12px; a muted header, then rows of
  swatch, name, right-aligned value. A 1px crosshair or a muted band marks the hovered slot.
- **Rows** (status, key/value, bar list, feed, files): 28px min height, 6px radius, `--row-hover`
  fill on hover when clickable, `:focus-visible` ring; state as a dot and a word, never a stripe.
- **Empty, loading, missing.** The frame and header stand first (motion.md "Lists and loading");
  loading shows final-geometry shapes after `--t-wait`, breathing; empty is a ghost grid or ghost
  rows with one muted line; a bound thing that is gone says so in one muted line. Never zeros that
  look real. A refresh keeps the last value.
- **Size.** Chat widgets max 640px wide and never scroll inside; the stage gets the same widget at
  stage width. Inline rules after OpenAI's: at most 2 prominent buttons per widget (more go in an
  overflow), no nested scrolling, a carousel 3–8 items of one shape.

### The catalogue

Fields in one line each; every block may also take `title`. ★ is new. "Bound" means it reads the
app's live data and changes on its own.

**Data**

| Block | Shows | Main fields | Moves |
|---|---|---|---|
| ★`kpi` | One number that matters: label, value, unit, change vs. before, optional spark | `label`, `value` (number) or `bind`, `format` (number, percent, tokens, money, duration), `delta {value, better: up\|down}`, `spark: number[]` | counts to its value; delta badge pops; spark draws |
| `stats` | 2–6 figures in a row (now: each may carry `delta` and `spark`) | `items[]` as kpi, smaller | as kpi |
| ★`progress` | Fraction done as a bar or a ring | `value`, `max`, `label`, `style: bar\|ring`, `tone`, or `bind` (a session's subagents/tasks) | fills; ring sweeps |
| ★`meter` | A whole split into parts, with an optional limit mark (context window, budget) | `segments[] {label, value}`, `max`, `marker {value, label}`, `unit` | segments grow in order |
| ★`barlist` | Ranked rows with a bar behind each label and the value at the right | `items[] {label, value, display?, session?}`, `sort` | bars grow; reorder slides |
| ★`tracker` | A strip of up to 60 small blocks, each a run or check, coloured by result, tooltip each | `items[] {tone, label}`, or `bind: {session}` (its recent tool calls) | blocks arrive left to right |
| `chart` | line, ★area, column (★stacked), bar, donut | as now, plus `kind: area`, `stack: true`; `usage` binding | line draws in; area fades under; columns grow; donut sweeps; on change, values tween |
| `table` | Rows and columns | as now, plus `align` per column, `emphasis` row | rows rise in order |
| ★`keyvalue` | Name/value pairs (a session's model, branch, safety) | `items[] {label, value, mono?}` | rows rise |

**Live state of the canvas**

| Block | Shows | Main fields | Moves |
|---|---|---|---|
| `status` | Sessions by state, live, or literal rows | as now | rows arrive, reorder slides, a state change flashes its dot and word |
| `timeline` | Steps with state, optional progress; bound to a session's run | as now | steps arrive; the active one breathes; progress fills |
| ★`feed` | The latest events, newest on top (a session's tool calls, the activity log) | `bind: {session}` or `{activity}`, or literal `items[] {label, detail, tone, at}`, `limit` ≤ 12 | new rows slide in at the top, older ones move down (FLIP) |
| `session` `zone` `usage` `threads` | The app's own cards | as now | redrawn in the kit's look; their numbers count, their rows arrive |

The stage's own cards (`show_card` on a voice call or from the agent, drawn in `StageOverlay`) are
drawn by the same kit components, so the stage never shows two looks; `stage-facts` CSS goes. This
is in increment 1.

**Content**

| Block | Shows | Main fields | Moves |
|---|---|---|---|
| `text` | Safe Markdown subset (unchanged renderer) | `markdown` | rises |
| ★`callout` | A note that needs noticing: info, ok, warn, error, with an icon and a word | `tone`, `title`, `markdown` | rises; error nudges once |
| ★`badges` | A row of short labels with tones (tags, states, versions) | `items[] {label, tone?}` | pop in order |
| ★`code` | A snippet in mono with its language, line numbers, Copy | `language`, `code` (≤ 200 lines), `highlight` lines | rises |
| `files` | Changed paths with +/−, optional diff (redrawn in the kit) | as now | rows rise; diff unfolds |
| `gallery` | Board images (unchanged rule: only images on the board) | as now | thumbs rise in order |
| ★`divider` | A hairline between groups | none | none |

**For the owner to act on**

| Block | Shows | Main fields | Consent |
|---|---|---|---|
| `actions` | Up to 4 buttons, 2 prominent at most | as now | unchanged: a tool that changes things, or one the page does not know, asks Confirm first and runs through `runVoiceTool(…, confirmed)` |
| ★`followups` | 2–4 chips of what to ask next | `items[] {label, text}` | none needed: a chip sends `text` as the owner's message, visibly, like typing it |
| ★`choice` | A question with 2–6 options; one pick, or several and Send | `prompt`, `options[] {label, detail?}`, `multi` | as followups: the pick is sent as the owner's message ("Option: …"); nothing runs on its own |

After a pick, `choice` and `followups` lock and show what was sent, also after the chat is
reopened or the app restarts. The click goes to main as `agui:pick {widget, block, option}`, a
narrow new message: main checks the widget, block and option exist and are unanswered, records
`answered` on the block (stored with the widget), sends the option's text as the owner's message
to the agent's chat, and sends the `STATE_DELTA`. The page cannot write anything else under
`/widgets`; `hub.report()` keeps refusing those paths.

**Layout.** Limits: up to 6 blocks at the top of a widget (as now) and 24 in all, counting what
containers hold. A container may hold a container of another kind one level down (tabs holding
columns or a section; a section holding columns), never its own kind and never deeper; carousel
items are never containers.

| Block | Arranges | Fields | Moves |
|---|---|---|---|
| ★`columns` | 2–3 columns side by side; they stack below 420px | `columns: Block[][]`, `widths?` | columns rise together |
| ★`tabs` | 2–5 tabs of blocks; the first open | `tabs[] {label, blocks}` | the chosen tab's fill travels (`.ex-seg` thumb); content cross-fades |
| ★`section` | A folding group with a heading and a count | `label`, `blocks`, `open` | folds with motion.md "Folding" |
| ★`carousel` | 3–8 items of the same block type, paged with arrows and dots | `items: Block[]` | native horizontal swipe, matrix dots, arrow keys and page count |

### Live values and in-place updates

- **Bound blocks** (as today, widened): `status`, `timeline`, `feed`, `tracker`, `progress`, the app
  cards, the `usage` chart, and `kpi`/`stats` items with `bind`. A `bind` is one of a fixed set of
  sources, never a free path into app state:
  - From the snapshot the page already holds: `{sessions: {state?, zone?, query?}, measure: count}`,
    `{zone: id, measure: needs\|working\|count}`, `{session: id, measure: subagents}`.
  - From the usage read the page already makes: `{usage: period, measure: tokens\|cost}`.
  - From one new read, made only while a bound `feed`, `tracker` or `timeline` is on screen and let
    go when it leaves (docs/memory-performance.md: the page keeps only counts for closed chats):
    a session's last tool calls (up to 60: name, label, result, time), from the transcript reader
    main already has, pushed again when that session's turn moves. `{session: id}` on those blocks
    uses it. A session's token count is not offered (the snapshot has none; the usage read is per
    period, not per session).
  - The activity log feed (`{activity}`) reads the entries the page already keeps for the log.
  They redraw when their source changes, tweening from the old value.
- **★`update_widget`** (new tool, safe, view-only): `{id, set: [{path, value}] (≤ 20), title?}`.
  `path` is a JSON Pointer into the widget's own blocks (`/blocks/0/value`,
  `/blocks/2/items/1/label`). Main applies the changes to a copy, re-validates the whole widget
  with the schema, stores it and sends a `STATE_DELTA` on `/widgets/<id>`; the page tweens
  numbers, re-sweeps rings, slides reordered rows and flashes what changed. Invalid → the tool
  answers the issues and nothing changes. This is how the agent narrates progress ("3 of 5 done")
  without stacking new cards in the chat. It answers the widget's new summary, like render_widget.
- Widgets keep their `at`; an updated one gets `updatedAt`.

### Motion

All in `motion.css` under "Widgets", tokens in `theme.css`, everything inside the
`no-preference` query; with Reduce Motion every component shows its final state at once and a
changed value fades its tint instead of moving.

| What | Says | How | Time |
|---|---|---|---|
| Widget arrives in the chat or on the stage | this is new | shell `rise`; blocks follow with `--i` × `--stagger-row`, capped at 6 | `--t-slow` |
| Number counts | it is this much | rAF tween writing `textContent` (no React state per frame), ease-out, from the last shown value (0 on first arrival only) | `--t-count` 600 ms |
| Line draws, area fills | the trend runs this way | `pathLength=1`, dashoffset 1 → 0, emphasized-decelerate; area fades after | `--t-draw` 700 ms, area +200 ms |
| Columns, bars, meter segments grow | how big each is | `scaleY`/`scaleX` from 0, `transform-box: fill-box`, staggered 24 ms capped at 300 ms | `--t-grow` 450 ms |
| Donut and ring sweep | its share | `stroke-dashoffset` over `pathLength=100` | `--t-draw` |
| Values change | it changed | geometry transitions to new values (`--t-reflow` 280 ms); the changed figure `pop`s and a 14% tint of its tone fades | 280 ms / 800 ms |
| Rows reorder, arrive, leave | moved, new, gone | FLIP via WAAPI (`useFlip`), new rows `rise`, gone rows fade `--t-exit` | 250 ms |
| Tabs, sections, carousel | here is the other view | thumb `translate`; fold per motion.md; carousel `translate` by one page | `--t-base`–`--t-slow` |
| Live mark | this follows the canvas | a still dot (no loop: a chat can hold many bound widgets); a figure that changes flashes once (`wk-flash`) | 900 ms |

Rules specific to widgets:

- **Animate on arrival, not on re-render.** A widget's entrance and draw-in play once, when it is
  new to the page (created in the last 10 s, or first seen on the stage). Reopening a chat, scrolling
  history or switching tabs shows widgets complete. `useArrival(widgetId)` remembers what played.
- **Only what is visible animates.** One shared rAF loop for all tweens, paused while the window is
  hidden or the reader is stale (it then jumps to the final value). Tweens are short (at most
  `--t-draw`), so off-screen widgets are not tracked. At most 8 widgets animate at once; the rest
  appear complete.
- **No loops but a busy dot and loading shapes**, both of which stop when stale.

### Safety (unchanged in kind)

Declarative only; every widget and every `update_widget` result is schema-checked in main; the
page draws only known types and anything else as text; Markdown stays the safe subset renderer;
`code` is text; images only from the board; no URLs to load. Buttons keep the Confirm gate;
`followups` and `choice` only send a visible owner message, which the owner could have typed. Size
limits on every string and array; depth ≤ 2; ≤ 24 blocks; ≤ 20 updates per call.

### Agent guidance

`render_widget`'s description and the prompt's "Showing, not telling" get the catalogue in one
compact paragraph and these rules: one idea per widget; a single number is a `kpi`, a share of a
whole a `meter` or `donut`, a ranking a `barlist`, many pass/fail results a `tracker`; prefer bound
blocks for anything on the canvas; at most 2 prominent buttons; offer `followups` when the next
question is likely; use `update_widget` to show progress on a widget already shown rather than a
new one; never repeat in words what the widget shows.

### Gallery and tests

- **Gallery** (`npm run widgets`): every component in every state (loading, empty, bound, literal,
  hover, the Confirm open, reduced motion) on the fixtures, in chat width and stage width, with a
  "replay arrival" button and a "change values" button that drives `update_widget`-style patches,
  so the motion can be judged. Invented data only.
- **Unit (vitest)**: schema accepts every fixture and rejects each limit; `applyWidgetPatch`
  (pointer rules, re-validation, limits); v1 widgets parse unchanged; binding measures from a
  demo snapshot; `update_widget` handler; useTween/useFlip with fake timers.
- **Browser (vitest + playwright-core, as `sidePanel.browser.test.ts`)**: the gallery renders
  every fixture with no console errors; a value change tweens and ends on the right text; reduced
  motion shows final values on the first frame; no element animates width/height.
- **e2e (`e2e/agui.spec.ts`)**: the demo agent's widgets render with the new look; an
  `update_widget` in the demo script changes a KPI in place; screenshots for the walkthrough.
- `noSideStripes.test.ts` and the existing agui tests pass.

### Increments (each merged to main and released)

1. **Kit and the polish**: schema split, primitives, the shell, every existing block and the
   stage's own cards redrawn on the kit with its motion, the colour rules, the gallery. Headless gallery screenshots go to the owner; work continues
   unless they object.
2. **New data and content components**: kpi, progress, meter, barlist, tracker, keyvalue, feed,
   callout, badges, code, divider, area/stacked charts, `bind` measures (and the on-screen read of a
   session's tool calls), `update_widget`.
3. **Layout and the owner's choices**: columns, tabs, section, carousel, followups, choice (with
   `agui:pick`); agent guidance; demo scripts using all of it.

## Decided by the builder (my calls, open to correction)

- Nested blocks rather than A2UI's flat id references: easier for the agent to write, and depth is
  capped at 2 so it stays small.
- `update_widget` patches by pointer into the widget rather than a separate data model: one
  structure to validate, and the agent already knows the widget it made.
- Charts stay hand-written SVG; no chart library.
- The icon set is a fixed list of about 20 inline SVG glyphs drawn for the kit (state, file, branch,
  clock, token, money, check, cross, alert, info, arrow up/down, play, pause, link, image, terminal,
  sparkle-free).
- Widgets saved before the change draw in the new look; nothing migrates on disk.
- Colour: zone/project series take the zone's hue; other series start at blue, so purple stays
  the focus colour (the reviewer pointed out `--chart-1` is purple and next to the highlight).
- Bindings the page lacks: one on-screen-only read of a session's tool calls; no per-session
  token count.
- Choices lock after a pick through a narrow, checked `agui:pick` message to main.
- The stage's own cards use the kit (increment 1).
- Limits: 6 top-level blocks, 24 in all; one level of a different container inside a container;
  carousel items are not containers.

## Left to the builder

Exact pixel values within the rules above; the icon drawings; how `useArrival` stores what played
(memory is enough); the gallery's layout; which demo scripts show which components.

### Project workflow diagrams

A `workflow_map` block stores one binding in its `id`. The project board automatically places one compact diagram per run of a predefined multi-step workflow. Finished runs share a workflow history control. A linked plan, ordinary request or worker assignment can be inspected in its chat or through an explicitly bound widget. Two runs stay separate even when the same request started them.

The Idle Wizard npm release pipeline also reports a diagram when its command runs in a Canvas chat. Its package banner identifies the script and its recorded stage headings identify each main action, including the separate Discord start and completion posts. Routine command output stays in the transcript.

The map follows the board’s task and infrastructure classifications, including the owner’s
presentation override. Operations use the board’s compact command chip and matrix indicator.
Feature work uses a regular card with the orchestrator’s step glyph. Both carry the live step label. Solid arrows point from
prerequisites to dependents. Dashed arrows identify direct assignments with a matching delivery
record. Steps with no recorded relationship get independent boxes. Narrow views use the same
edges beside a single column of tasks. Longer diagrams scroll inside their reserved board tile.
Details lists recorded predecessors, including external chats and “any” joins, and exposes
the runner's existing review and retry buttons. Opening the diagram only reads these records.
