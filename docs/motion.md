# Motion on the canvas

How things on Agent canvas arrive, answer and leave, and how to add motion that matches. Read this
before animating anything; read `web/src/motion.css` beside it, since that file is the system.

Motion here has one job: tell the owner what just changed and where to look. A card that needs you
rings once and then glows; a dialog rises from where the page was; the view travels to the card you
jumped to, so you know where on the desk it is. If a motion does not say something like that, it
does not go in.

## Where it lives

| Piece | File |
|---|---|
| Tokens: easings, durations, stagger step | `web/src/theme.css` (`--ease-*`, `--t-*`, `--stagger`) |
| Every entrance, exit, hover, press, loop and keyframe | `web/src/motion.css` (loaded last) |
| The view travelling (Fit, jump to a card, zoom reset) | `glide` in `web/src/canvas/usePanZoom.ts` |
| Cards moving to a new slot instead of arriving again; a removed card's exit | `web/src/canvas/cardGlide.ts`, run by `Canvas.tsx` after every render |
| Exits for surfaces React unmounts (the dialogs) | `web/src/useClosing.ts` plus `.is-closing` in `motion.css` |
| Side panels' shell (glass, corners, header) and their one slide | `web/src/sidePanel.css` (`.side-panel`, `.is-right`, `.side-head`, `.side-solid`) and "side panels" in `motion.css` |
| Exits for side panels (the chat panel, the preview, the project explorer and its file), and "it just opened" | `web/src/useLingering.ts` (`Lingering`, `useLingering`, `useArriving`) plus `.is-closing` and `.is-*-opening` in `motion.css` |
| How far open a side is: the chat panel's column, how far the preview beside the chat has come out, how far the Sessions drawer has come out | `--panel-open`, `--dock-open` and `--sessions-shown`, registered in `web/src/theme.css`, used in `app.css`, `chat.css`, `boardShell.css` |
| Docked chat | Right-edge CSS transitions in `web/src/motion.css` and the exit lifetime in `web/src/useLingering.ts` |
| Widgets (the agent's generative widgets, and the stage cards drawn by the same kit) | arrival choreography in "widgets" in `motion.css`; when a widget may play (`useArrival`), counting figures and their flash (`useTween`), rows sliding to a new place (`useFlip`) in `web/src/widgets/kit/motion.ts`; charts moving to new data in `web/src/widgets/blocks/chart.tsx`. See `docs/widget-kit.md` |
| Stagger order | `--i` set inline by `Zone.tsx` (zone index) and `Card.tsx` (card index in its zone); rows in the explorer take theirs once, when they arrive (`web/src/explorer/cascade.ts`) |

`motion.css` has three parts. **Feel** is how controls look at rest, hovered, pressed and focused,
and is always on. **Motion** is everything that moves, inside
`@media (prefers-reduced-motion: no-preference)`. **Quiet** stops live-looking motion while the
reader is unreachable (`.app.is-stale`).

## Tokens

| Token | Value | Use it for |
|---|---|---|
| `--ease-snap` | quick start, long soft landing | things that travel: zones gliding, the panel, menus, thread items |
| `--ease-spring` | lands a little past its mark | things that arrive or answer a press: cards, dialogs, buttons, counters |
| `--ease-out` | plain ease-out | colour, border and shadow fades |
| `--ease-in` | accelerates away | exits only |
| `--t-fast` 120 ms | | hover colour |
| `--t-base` 180 ms | | press, small state changes |
| `--t-slow` 280 ms | | small entrances (a row, a banner) |
| `--t-enter` 340 ms | | main entrances (card, toast, counter pop) |
| `--t-exit` 140 ms | | every exit; must match `EXIT_MS` in `useClosing.ts` |
| `--t-chat-enter` 340 ms, `--t-chat-exit` 220 ms, `--t-chat-fade` 90 ms | | every side panel opening and closing (`--ease-chat-in`, `--ease-chat-out`), and its fade with Reduce Motion. The exit matches `CHAT_EXIT_MS`, the fade `CHAT_FADE_MS` in `useLingering.ts`. |
| `--t-panel` 320 ms, `--t-panel-exit` 200 ms | | the Sessions drawer's travel; a zone's fold closing (`PANEL_EXIT_MS`). |
| `--stagger` 34 ms | | delay per card; zones use 55 ms; both are capped (10 cards, 8 zones) |
| `--stagger-row` 16 ms | | delay per row in a list (the explorer's tree, the Git changes, the activity log), capped at 10 rows, so the last row starts within 160 ms |
| `--t-dot` 45 ms, `--t-step` 120 ms | | micrographics: the gap between a dot-matrix plate's dots switching on, and one step of the working ring's lit dot (8 steps a turn) |
| `--t-call` 2.4 s | | the needs-you plate: one dim step every `--t-call` |
| `--t-dot-sweep` 8 ms | | micrographics primitives: the gap between a heatmap's dots (in reading order, capped at 40) or a barcode's marks (per unit, left to right) switching on |
| `--type-label`, `--label-track`, `--type-kv`, `--type-title-xl` / `-l` / `-m`, `--title-track`, `--dot-now` | | micrographics type and the one accent dot (not motion, listed here with the primitives that use them): mono uppercase labels (10.5/14, tracked .08em), key–value rows (11/16), tight sans titles (28/32, 20/24, 15/20, tracked −.03em), and the colour of the cell or centre that is now (`--highlight`) |
| `--t-wait` 160 ms | | how long a read may take before the page says it is loading; see "Lists and loading" |
| `--t-stage-light` 4 s, `--t-call-breathe` 2.8 s | | how long a voice call's light stays on what it points at before it fades out (`STAGE_LIGHT_MS`), and its status dot breathing while it listens |
| `--t-globe-turn` 20 s, `--t-globe-working` 8 s | | one turn of the agent's idle globe at rest, and while the agent works (read by `agent/idleGlobe.ts`) |
| `--t-globe-board` 30 s | | one turn of a globe on the board (a project orchestrator's card), read by `agent/boardGlobes.ts`; slower than the corner globe, as there can be many |
| `--t-count` 600 ms, `--t-draw` 700 ms, `--t-grow` 450 ms, `--t-reflow` 280 ms, `--ease-decel` | | the widget kit: a figure counting to its value (`COUNT_MS`), a line drawing or a donut sweeping, columns and bars growing, a changed value moving (`REFLOW_MS`); `--ease-decel` lands marks softly |
| `--t-pointer-ring` 520 ms | | the ring that spreads once from where the agent clicked or typed, in the Agent browser's live picture |

Exits are always shorter than entrances. Nothing the owner is waiting on takes longer than about
400 ms; the view's trip is 360 ms (`GLIDE_MS`).

## The vocabulary

Reuse these keyframes before writing a new one.

| Keyframe | Says | Used by |
|---|---|---|
| `card-in`, `zone-in` | this is new on the desk | cards that are really new (staggered), zones |
| `card-out` | this left the desk | the copy a removed card leaves behind |
| `rise`, `drop-in`, `step-in`, `reveal` | this row arrived (from below, above, the left, or unfolded) | thread items, waiting tags, tool rows and live calls, opened details, a finished turn's Process opening (it folds back with `process-fold` over `--t-exit`, `PROCESS_EXIT_MS` in `Thread.tsx`; reduced motion: it opens and closes at once) |
| `bubble` | you sent this | your own message |
| `menu-in`, `dialog-in` / `dialog-out`, `toast-pop` | a surface opened or closed | menus (the panel header's thread menu under "New thread ⌄" and its "⋯" menu, the top bar's update panel), dialogs, undo toast |
| `unfold`, `turn-in` | this opened under its heading | the preview's controls, and the chevron that closes them |
| `turn` | asked again | the explorer's Reload arrow, once for each press |
| `pop` | this number changed | zone count, the top bar's "need you" chip (keyed by its words) |
| `wake`, `settle` | this control is now live or chosen | Send and Start becoming ready, the chosen segment or option |
| `ripple`, `ask-ring` | look here, once | a card turning needs-you or done, an approval arriving |
| `halo` | still waiting on you | needs-you cards, for as long as they wait |
| `pointer-ring` | the agent acted here | the mark on the Agent browser's live picture where the agent just clicked or typed: one ring spreading from the dot, once per action (web/src/browser). Not drawn while a recording runs (the recorded picture carries the driver's own marks). The status dot beside "is driving this browser" uses `breathe`. With reduce motion: a still dot and a still mark |
| `breathe` | still going | Stop while a turn runs; the core of a plan step's glyph while its chat works (docs/plans.md; a step whose status changes pops its new glyph once with `pop`, never on arrival); a running tool call's dot (the row itself stays still: no bar, no glow); the Git button whose action is running; the shapes standing in for a list that is still being read |
| `link-flow` | the session this waits for is still working | a link line's dash, flowing toward the card that waits (docs/links.md); still once done, under reduced motion, and when the reader is stale |
| `wk-draw`, `wk-sweep` | this line or share was just drawn | a new widget's line chart (the path drawing from its start, then its last dot popping in with `wk-dot-in`) and donut (its parts sweeping round in order). Only a widget made in the last 10 s, or one the stage shows for the first time on this page, once (`useArrival`); reopened history is drawn complete. Reduced motion: drawn complete |
| `wk-grow-y`, `wk-grow-x` | this amount just arrived | a new widget's columns (from the baseline, staggered by 24 ms) and bars and progress (from the left). Later changes move the marks in JS from where they are, never from zero |
| `wk-flash` | this figure just changed | a counting figure in a widget that changed after it arrived: it lights in the info hue once while it counts (`useTween`, `[data-changed]`). Not on arrival. With reduced motion the figure jumps to its new value and only the colour fades back (`wk-tint`) |
| `nudge` | that did not work | error lines |
| `mx-on` | this state just appeared | pictogram dots switching on in drawing order, `--t-dot` apart; More's three dots in order on hover. A switch (`steps`), never a fade |
| `mx-call` | still waiting on you | needs you: the amber plate dims one step in a sweep. Once every `--t-call`, stepped; held while stale and while the Sessions drawer is closed |
| `mx-wink` | said, once | answered: the plate blinks once as it settles; to look at: its centre winks twice; interrupted: one quick flicker. Then still |
| `mx-walk` | still working | the working plate: its ring dim, one bright dot circling it clockwise with a two-dot trail, a step every `--t-step` (a turn in 8 steps). With reduced motion the ring is lit and still. Held when the reader is stale and while the Sessions drawer is closed |
| `roll-up`, `roll-down` | this count went up / down | a count in the Sessions list (each group's, and "N working") rolling to its new figure inside its own clipped line (`Roll.tsx`). The first value stands still |
| `roll-up`, `roll-away` | the next step | a running turn's live line in the chat (`LiveLine.tsx`): the new step rolls up into the line while the last one rolls away above it over `--t-exit`; the same step only changes its words. Reduced motion: the words change in place |
| `rewind` | hover on the Activity log | its clock winds back a little and returns; New's plus turns a quarter (a transition, not a keyframe) |
| `stage-light` | the voice call is talking about this | the light a voice call puts on a card, zone, note or preview it points at: a hairline `--stage-edge` and a soft `--stage-glow` that swells as it lands, holds, and fades out over `--t-stage-light`, when the light goes out (also when the owner clicks it, and when the call ends; never a thick outline or a side stripe). No arrow or pointer mark: the view gliding there and the glow are the whole cue (voice/StageOverlay.tsx) |
| The globe button | hover | the globe button is the bare pixel globe on the canvas (no fill, edge or shadow), 64px (`BUTTON_GLOBE`) in a round 72px hit area, its pixels re-cut at that size (about 2 CSS px each, so more pixels, not larger ones): hover brightens it, grows it a touch and strengthens its glow over `--t-base` (a soft grey glow at rest, the state's hue a little stronger otherwise); press gives as other small controls do. Its state is never an outline and never a tint of the planet, which stays white: a soft radial glow behind the globe (strongest at the centre, gone before the rim) in the state's colour: working the highlight, needs you amber, to look at purple, done green, interrupted calm red, idle none. The shoulder badge identifies working, approval, question, answered, terminal prompt, to look at, done, or interrupted. A change of state crossfades over `--t-slow` (registered `--orb-tone`, `--orb-glow` in agent.css); with reduced motion it changes at once. The Dock icon follows the same rule (electron/planetIcon.ts, dockAnimator.ts): a white planet on the dark tile, the state a radial glow on the tile brightest behind it, crossfading in 4 images over 280 ms while it may move. Needs you and interrupted add a "!" badge; replied and to look at carry no mark |
| The idle globe | the canvas agent is here; turning faster, and its brightness breathing, while it works | every globe in the app is this one, scaled (agent/idleGlobe.ts, agent/IdleGlobe.tsx): the globe button's orb (in every state, needs-you included, white, its state a glow behind it: see the globe button), the canvas agent's empty chat, and a call's avatar. A planet of square pixels on whole device pixels, monochrome in `--orb-ink`, about 30 fps on one 2D canvas, about one pixel per 2 CSS px (at most 36 across the ball). It reads as a ball (shared/sphere3d.ts, shared/planet.ts): seen in perspective, lit from the upper left with a soft terminator, its squares dimmer and a device pixel smaller at a time toward the rim, a faint atmosphere on the lit rim (left out below 20 pixels across), turning steadily about a leaning axis. Round it run rings like Saturn's in its equator, so the ball and the rings lean together: the whole planet is turned about 25° on the screen (`ROLL`, its axis to the upper left) and seen from about 24° above the rings' plane (`TILT`), so they show as an open ellipse rising from lower left to upper right. A few concentric bands of dots (a faint inner band, the bright broad one, the Cassini gap, the outer band; two bands with a wider gap below 34 pixels across), brighter toward the viewer and the light, dark where the ball's shadow falls on them; their near half crosses in front of the ball (the ball shows dimmed through it), their far half is hidden where the ball covers it, and their shadow lies across the face in a faint band beside them. They read as their own body: a dark gap of at least 0.4 radii (`RING_CLEARANCE`) between the ball's rim and their inner edge, finer dots than the ball's in their own, slightly cooler ink (`--orb-ring-ink`, mixed from `--orb-ink`, so a tint of the ball tints them too), and a crisp edge where the near half crosses the ball (a cell is the ring's or the ball's). Their particles orbit against the ball's turn and faster: the bright band `RING_SPEED` (2.5) times the ball's pace, at rest or at work, the inner bands a little faster and the outer slower (every band 2 to 3 times), clumps drifting round and bright specks riding the orbit, twinkling a little. The ringed canvas reaches past the globe's box (about 4 times its size, `RING_SPAN`) and takes no clicks, so a button's hit area and badges stay as they were; the globe button's globe (and the Log button above it, which it lines up with) stands 34px in from the workspace's edge, so the rings are never cut off. In a call the rings brighten gently with the owner's voice (the mic level, eased over 0.25 s); the planet itself follows the call: working while the agent thinks, acts or speaks, at rest while it listens. It is the one loop that runs at rest, so it stays slow, small and white, never takes a state colour (the glow behind the agent's orb and its badge do: agent.css), and stops when it is out of view, the window is hidden, the reader is stale, or a call's globe covers it. Reduced motion draws one still frame, rings included: no orbit or drift, the specks held where they are, and the rings do not follow the voice |
| The board's globes | this project has an orchestrator; it turns as the corner globe does | the ringless planet on a project orchestrator's card (agent/BoardGlobe.tsx, agent/boardGlobes.ts): the crisp idle globe, turning slowly about the same leaning axis under the same still light, one turn in `--t-globe-board`. See "Globes on the board" below for how its picture follows the zoom and what it costs |
| Settings → Voice's voice cards | hover, picked, downloading | a picked local voice has a graphite fill and a check. Played waveform bars follow the recording’s playback position; picking it gives as wide rows do (scale 0.985), its Preview button as small controls do. The download's bar fills its width over `--t-base` between progress updates (voice.css `.voice-progress`). Reduced motion: no transitions, the same fills |
| The pixel globe | the call is listening, thinking or speaking | the voice call's avatar by default: the idle globe above, with its ring, at the call's size (voice/LetterGlobe.tsx `CallAvatar`), docked in the panel and in full view; while a call is on, the globe button shows it too (the same canvas, its ring following the voice). It turns faster while the agent works and holds its resting pace while it listens |
| The composer's light | a composer's microphone is listening: dictating into a chat, or a call's line open and not muted | a soft spectral dome rising from the composer's bottom edge, centred, blue-white at its core out through teal, green and amber to a red halo, warmer to the left and pinker to the right (chat.css `.cp-glow`, colours `--glow-*`). It follows the microphone's level (voice/micLevel.ts: the listener's meter, the realtime call's own, or a preview's script): one frame loop in chat/ComposerGlow.tsx eases a beam toward the level, rising in about 60 ms and falling in about 300 ms, and sets only the dome's scaleY (from its foot), its opacity and its core's opacity, with a sideways drift of a few pixels. Silence is a faint sliver; loud speech fills about 60% of the box's height and reaches its bottom corners. Off it fades with the beam and the loop stops; it skips frames while the window is hidden. Reduced motion holds a small still glow while listening |
| A composer's status line | there is something to say: Working, Waiting for you, Listening | fades in over `--t-base`; the dot breathes with the call's while listening |
| The letter globe | the call is listening, thinking or speaking (picked in Settings → Voice) | the voice call's avatar in its layer and, smaller, in the globe button (voice/letterGlobe.ts): pace and ripple follow the call's phase; reduced motion draws still frames on change, no particles |
| Provider portraits | idle, working, or attending to the pointer | hovering the card turns the portrait toward the viewer and pauses typing at the computer until the pointer leaves. A running turn's live line in the chat carries the working portrait in place of typing dots, and the chat header's portrait holds still meanwhile |

## Micrographics

Small marks carry state the way an instrument's dot-matrix display does. The adopted principles
(from a study of a data-sheet micrographics style; the study itself is in the session's artifacts,
not the repo):

- **The dot is the atom.** A state mark is a 3 × 3 plate of large dots (`web/src/micro/MatrixGlyph.tsx`),
  large enough to read at list size (the owner chose it over a finer 5 × 5 plate, which blurred at
  15 px): working the outer ring, needs you the whole plate in amber, done the whole plate in green,
  answered the whole plate in the answered ink, to look at the whole plate in purple, interrupted
  "×", idle one dot. Every dot of the grid is drawn, the unlit ones faintly in a neutral, so the
  plate reads as one object whatever is lit. The full plates share a shape and differ by colour and
  by motion; the group's heading and the row's word say which. Sessions shows a plate in each group heading. Each row keeps its provider portrait.
  The board, group headings and counts use the same 15 px state plate. A provider's character (`ProviderGlyph`) needs more cells and uses a 5 × 5 plate of finer
  dots in the same 15 px box. The chat's single status dot (`.dot`) is 7 px everywhere, a tool
  row's included (it was 6 px).
- **One live colour.** The plate's lit dots take the state's colour at full strength (amber, green,
  red); unlit dots and everything around stay neutral. Never two hues in one mark.
- **State changes.** The nine cells stay in place as their ink and brightness change in discrete steps.
  On Done → Idle the eight outer cells dim along the diagonal and the centre stays lit. The card's
  state word and the sidebar row's text settle into place over `--t-enter`. They keep their identity
  through progress updates. Reduce Motion shows the destination immediately.
- **Motion says once, loops only for "still going" and "waiting on you".** Every plate plays its own
  short motion when it appears (see `mx-wink`, `mx-call` above) and the calm ones (done,
  answered, to look at, interrupted, idle) then hold a still frame, so nothing they show costs a frame
  at rest. Hover marks play one short motion that says what the control does and stop. Two loops
  remain, both stepped (the page is touched at each step, not every frame): the working ring while a
  session works, and the slow `--t-call` pulse of the needs-you plate. With reduced motion every
  plate is its still frame.
  A count that repeats down a list or across the board (each zone's working count: its row in the zone
  pickers and the mark above its top edge) draws the working ring lit and `still`, so many of them stay
  quiet; the top bar's one total keeps the circling dot.
- **Facts in small mono.** Figures and compact facts are Geist Mono with tabular numerals, so a
  count can roll without the line moving.

The style's signature pieces (its typefaces, logo marks, barcodes and layouts) are not copied; only
these principles are. The primitives below are drawn from them (the barcode's marks come from our
own hash of an id, not from any published code).

### Primitives

Shared pieces in `web/src/micro/`, not yet used by a live surface. Each is neutral ink
(`currentColor` or `--muted`); the only colour is `--dot-now` or a tone a caller passes for a state
or an identity. Their motion is one switch-on as they arrive (`mx-on`, `steps`), in
`motion.css`'s micrographics block; none loops, so none needs a line in Quiet, and with reduced
motion each is drawn at once.

- **Type** (`micro.css`): `.mlabel` (mono uppercase micro-label, muted), `.kv` and `KV.tsx`
  (`<KV rows={[[label, value]]} />`, a `<dl>` with a fixed 96 px label column, `--kv-label`),
  `.mtitle-xl`, `.mtitle-l`, `.mtitle-m` (big tight sans titles) and `.mindex` ("P / 01"). Static.
- **`DotHeatmap`**: how much happened when, as dots on an 8 px pitch: a pin-prick for nothing, then
  four steps of opacity (`heatLevels`: `ceil(v / max * 4)`); the cell that is now in `--dot-now`;
  an optional "LESS ● ● ● ● MORE" legend. Row labels sit on the dot pitch, so give sparse ones
  ("MON", "", "WED"). Motion: its dots switch on in reading order, `--t-dot-sweep` apart (at most
  40 steps).
- **`DotBarcode`**: who this is, as a dot-and-dash strip drawn from an id (`barcodeMarks`: FNV-1a
  seeding xorshift32; the mockups use the same algorithm). Decoration unless given a `label`.
  Motion: its marks switch on left to right, `--t-dot-sweep` per unit.
- **`HalftoneImage`**: a picture as dots that grow with darkness (`halftoneRadii`:
  `maxR * sqrt(1 - lum)`), read once through a small offscreen canvas and drawn once as one SVG.
  No motion.
- **`HatchRule`**: a pause between sections, a 6 px band of fine −60° lines across the width
  (`.hatch`). Horizontal only. No motion.
- **`OrbitDiagram`**: what circles what, as dotted rings (the outer brighter), bodies on them with
  leader lines out to their labels, and a soft centre dot (its tone, else `--dot-now`). Motion:
  its bodies (each with its leader and label) switch on in order, `2 × --t-dot` apart.
- **`DotGlyph`**: small things named by a 5 × 5 pictogram on the provider's plate (`Plate` from
  `MatrixGlyph.tsx`): `branch`, `clock`, `model`, `folder`, `terminal`, `eye`, `check`, `plan`,
  `key`, `chip`, `globe`, `link` (`DOT_GLYPHS`), in the ink of the text beside them. Motion: as a
  provider's plate, its dots switch on in drawing order (`mx-on`), then hold.

The chat's approval card (`chat/ApprovalCard.tsx`, `.t-ask`) is built from these: the working
plate's ring in the needs-you amber (`MatrixGlyph state="working" tone="needs"`) and a "Waiting for
you" micro-label, the tool named at the far end, a `HatchRule` at the zone header's height, a dashed
amber edge all the way round, key plates, and the "Always allow" scope under a dotted rule, directly above
the buttons. The explanation uses 12px body text and the exact command prefix uses monospace.
Questions are asked in a panel attached to the top of the composer, not in the thread
(`chat/QuestionComposer.tsx`). It is the approval card's call: it arrives as the card does (`rise`,
`ask-ring`), with the amber ring circling beside "Waiting for you". It shows one question at a time,
each rising in (`rise` on `.cp-q`) where the last one stood. A choice's toggle is a 3 × 3 dot plate
that lights dot by dot when picked (`mx-on`). In the thread every question reads alike whoever asked
it, labelled "answer below" while it waits. Reduced motion shows each question at once.

## Rules that keep it working

No motion or state ever arrives as a stripe down one side of a row, card or panel (a "left accent
bar"): the owner dislikes them. Selection, hover, running and attention show as a fill, a ring, a
glow around the whole shape, a dot or a word. See "No side stripes" in `AGENTS.md`;
`web/src/noSideStripes.test.ts` fails on any that creep in.

1. **Position and motion use different properties.** A zone's place and a dragged card's offset
   are the `translate` property (inline). Keyframes and states use `scale`, `rotate`, `opacity`,
   and `translate` only on elements that do not own one. The provider portrait follows the pointer within its fixed frame.
   This is why a card can be lifted, tilted and dragged at once, and why a zone can scale about its
   own middle wherever it sits. Never put `translate` in a keyframe that runs on `.zone`.
2. **Loops move by opacity and scale only**, on a pseudo-element when a glow is involved (the halo
   is a static shadow whose opacity breathes). One-shots on a single element may repaint
   (`ask-ring`). Every loop marks something still going on (working, waiting on you, a turn that
   can be stopped, reconnecting, loading); a loop that marks nothing does not go in.
3. **Motion never changes layout on the board.** Sizes are measured with
   `offsetWidth`/`offsetHeight` to place zones and stack cards; animating width, height, margin or
   padding there would feed back into that. Entrances in the thread stay within its bottom
   padding, so following the newest message is undisturbed. Outside the board a few things do
   change size, each in a way that costs one cheap layout a frame: the page's panel column (see
   "Side panels"), and one small row that folds (see "Folding").
4. **State changes replay by remounting.** A counter that should pop when it changes gets
   `key={value}`; the current-activity line is keyed by its text. Adding a class restarts an
   animation only if the animation's name is new to the element, which is how a card rings when it
   turns needs-you without replaying its entrance (`card-in` stays first in the list).
5. **What stays, moves; only what is new enters, and only what is gone exits.** When a zone
   restacks or a card changes zone, React draws the card in a new element. `cardGlide.ts` reads
   the board after every render: a card it has seen before glides from where it was drawn to its
   new slot (FLIP, 320 ms, picking up mid-way if it was already gliding, and from the pointer if
   it was just dropped) and is marked `data-moved`, which turns off its entrance and the cues it
   already played (`data-quiet`, `data-still`). A card it has not seen plays `card-in`. A card
   gone from the whole board leaves a copy of itself for `card-out`. Never fade or scale a card
   that is only changing place. With reduced motion cards jump and nothing is left behind.
6. **The view travels; the owner's hand does not wait.** `fit`, `centerOn` and `zoomTo` glide; a
   wheel or a drag stops the trip where it is; panning, wheel zoom and dragging are never eased.
   Zone focus uses this same camera. Other zones fade with their cards, then unmount. On return,
   visible zones fade in together. Distant zones keep their measured space and mount as the camera
   approaches or in small batches after the trip. Reversing a return keeps its overview destination.
   The first framing of a fresh board is instant. A hidden window, or reduced motion, jumps.
7. **Exits need help.** Surfaces unmount when closed, so an exit needs one of two things. A
   surface that closes itself (a dialog, a row with its own ×) uses `useClosing(onClose)`: it sets
   `closing`, the surface takes `.is-closing`, and `onClose` runs after `EXIT_MS`. A surface the
   page's state opens and closes (a side panel: Esc, ×, Back, another chat, its session gone) is
   wrapped in `Lingering` instead; see "Side panels". Small things (menus, toasts) just go.
8. **Reduced motion keeps the information.** Everything that moves is inside the media query; the
   amber edge, the state line and the selection outline say the same thing without it. Short opacity fades can remain. Do not put
   meaning only in a motion.
9. **Stale means still.** Anything that looks live gets a line in the Quiet block. A canvas that
   animates itself (the idle globe) cannot be stopped from CSS: it watches `.app` for `.is-stale`
   and holds its frame, and the Quiet block says so in a comment.
10. **Colour keeps its job.** Amber is "needs you", green is live or done, the highlight (purple)
   is focus and selection. Glows follow the same rule: the composer's focus ring is the highlight,
   an approval's ring is amber.

## Side panels

Every surface that opens at a side of the window is a side panel (`web/src/sidePanel.css`): the chat
dock, the project explorer and the file open beside it, a preview docked left or right, and the
activity log. They share one shell and one motion, the chat dock's, so a new one gets both from
`.side-panel` (and `.is-right` at the right).

- **One shell.** A pane floating inset from the window by `--side-gap` (8 px) with the chat's
  corners (`--side-radius`), smoked glass (`--board-pane`, `--board-blur`, `--board-shadow`; no
  outline, as the cards: `--overlay-edge` is transparent and turns visible under Reduce
  Transparency, Increase Contrast and forced colors) and header (`.side-head`: `--side-head-pad`, `--side-title`). Glass follows
  Settings → Glass zones (`data-glass-zones`, mirrored on the root for panels portalled out of
  `.app`); Reduce Transparency and forced colors give a solid pane. A file, a diff, a terminal or a
  page sits on an opaque face inside the glass (`.side-solid`, or the preview's own frame).
- **One slide.** A side panel enters from its own side over `--t-chat-enter` with a small overshoot
  and leaves the way it came over `--t-chat-exit`. Left-hand panels come out from under the rail,
  each under the one before it; the preview beside the chat comes out from under the chat's edge
  (a transition on `--dock-open`, cropped as it goes). Only transform and opacity move, so text is
  laid out once. They are transitions, not keyframes: a toggle pressed mid-way turns the panel
  round from where it is, and a panel reopened while it leaves is the same element. The activity
  log is a light popover and does the same through the top layer (`display` and `overlay` wait for
  its slide). Reduce Motion: a 90 ms fade in place.
- **The board stays put.** The chat reserves its column once when opened and releases it at once
  when closed, sliding out over the board. Panels on the left float over the board as the Sessions
  drawer does: nothing under them moves. Fit and keeping a focused card in view use the board left
  of what covers it (`exposedLeft` in `usePanZoom.ts`), and the canvas agent's globe steps past them
  (`--left-stack`, set by the explorer on `.canvas-area`).
- **Two at once.** The chat keeps the right, with a preview docked right beside it. On the left
  they line up from the rail outwards: the explorer, its file, then a preview docked left (anchored
  to the explorer's and the file's edges), and the activity log after whichever is open. The
  explorer's width keeps 320 px of board beside it. The Sessions drawer folds when the board is
  narrow with the explorer open.
- **Entering is opening, not appearing.** The slide plays only while `.app` carries
  `.is-panel-opening`, `.is-preview-opening` or `.is-explorer-opening` (`useArriving`, about one
  entrance long). One chat taking another's place in an open panel is not an opening: the panel
  stays, and the new header and conversation, which are keyed by the chat, fade and rise in. The
  explorer moving to another zone's folder, and a preview following the chat to another session,
  fade in where they stand.
- **Leaving is lingering.** `Lingering` (or `useLingering`) keeps the last element it drew for
  `CHAT_EXIT_MS` (`CHAT_FADE_MS` with Reduce Motion) with `closing` set; the component adds
  `.is-closing` and `inert`, and the exit runs on the real element with the scroll place and draft
  it closed with. The page's state has already moved on: focus is back on the canvas, the hash is
  clear, and tests see no panel by role.
- **Closed means gone.** A closed panel is unmounted (the log's popover is `display: none`), so
  no blur is drawn and nothing costs anything while the board pans. Run output inside a zone takes
  a card's smoked glass without a blur of its own; the zone's pane already blurs the board.
- **The native page follows, or waits.** The Browser tab is a native view laid over a frame; it
  cannot fade or scale with the page. Beside the chat, where the page only slides and is cropped,
  `BrowserTab` places it every frame while the window's transition runs (the area beside the chat
  is its clip, so the page keeps its layout size and never reflows mid-way). Anywhere else
  (docked left, on the canvas, in a zone) `PreviewWorkspace` hides it while its window plays an
  entrance or an exit (`moving`) and places it once the window stands still.
- On the board a preview is a thing on the desk, not a side: a tile placed on the canvas or
  opened in a zone plays `card-in`, a closed one `card-out` in its place before its row takes
  over, and the row itself arrives and leaves the same way. Zone layout and drop targets take their
  final sizes in one step. The painted rim and header ease to the measured bounds, with a small
  overshoot on automatic changes and immediate feedback during a manual resize. Displaced tiles
  and neighbouring zones glide to their slots. Removing a whole zone leaves its rim and label
  just long enough to fade, and a removed thread note fades where it stood.

## Lists and loading

The project explorer's two tabs (Files, Git) are the model for a list that is read from disk and
shown in a panel.

- **The frame stands first.** What does not depend on the read is drawn from the first frame and
  keeps its place: in the Git tab the branch row, the staged row and the composer, with the line
  that says why Commit is off holding the room for "Reading Git changes…". When the read is back
  nothing under the list moves; only the list fills in. Do not swap a loading line for the whole
  surface.
- **A quick read shows only its result.** A loading line (`.is-loading`) and the shapes that stand
  in for the Git list (`.git-ghost`) are in the page at once, for assistive tech (`role="status"`,
  `aria-busy`), but unseen for `--t-wait`; then they fade in, and the shapes breathe one after
  another. A read that is back sooner never flashes them. With reduced motion they show at once,
  and still.
- **What was read last is shown at once.** A tab is drawn afresh each time it is entered, so the
  explorer keeps the Git status it last showed and hands it back (`seen` in `GitPanel.tsx`): the
  list is there on the first frame and Git is read again behind it. A diff keeps its lines while it
  is read again, and takes a fixed share of the panel, so the list above does not move from one
  file to the next. Only another file starts from "Loading diff…".
- **Rows that arrive together follow one another.** Each row's entrance waits `--i` times
  `--stagger-row`, capped. A row takes its `--i` once, when it is first drawn (`cascade.ts`), and
  never again, because a delay that changes under a playing entrance makes it jump. The whole list
  counts from its top when the tab is entered; a folder's or a group's own rows count from their
  heading when it opens.
- **The chosen tab's fill travels.** A two-way switch (`.ex-seg`) draws its fill as one thumb under
  both labels and moves it with `translate`, so it slides from one choice to the other.

## Folding

One row changes height, outside the board: the preview's controls (`#pv-options`). It eases
between `0` and its own height with `interpolate-size: allow-keywords`, clipped only while it
moves. It is `hidden` when folded, so its way out is a transition with `display … allow-discrete`
and its way in the `unfold` keyframes. Do not fold anything inside a zone this way.

## Sessions sidebar

Sessions slides over the left edge of the board in 320 ms and closes in 220 ms. A fixed viewport clips the session list and reveals a stationary pane of smoked glass underneath. The globe button travels beside the drawer on the same curve, with its travel capped to the available workspace. A second toggle reverses both from their current positions. The icon rail and canvas viewport keep their dimensions.

Nothing beside the drawer jumps. `--sessions-open` (`boardShell.css`) is where the drawer is going, 0 or 1 (BoardShell reads it for Auto); `--sessions-shown`, registered in `theme.css`, is how far it has got, eased on each child of `.board-shell` over the drawer's time and curve and inherited below them. The glass's edge and the navigation's width, the folded title tab's overhang and corner, the rail's divider, and everything placed beside the drawer are computed from `--sessions-shown`: the board's top bar (anchored to the navigation's right edge), the explorer, its file and a preview docked left (`--preview-sidebar-space`, and their `top` stepping down past the folded title tab), and the linked view. So they travel on the drawer's curve and turn round with it. Place anything new that sits beside the drawer from `--sessions-shown` or the `--board-navigation` anchor, never from `data-sessions-visible`, which flips at once. The activity log's drop below the folded title tab still switches at once; it is a light popover, so the toggle's own click closes it first. Reduce Motion changes all of it immediately.

## Docked chat

Docked chats slide from the right edge over 340 ms with a small overshoot; every side panel shares this slide. Closing uses the mirrored curve over 220 ms. The board reserves or releases its column once. Only the panel’s transform and opacity transition, so text keeps its final width. The closing panel stays mounted and inert. Toggling again reverses from its current position. Reduce Motion replaces both directions with a 90 ms opacity fade.

The planet that opened the chat fades to 24% opacity. The corner renderer draws its face and rings on separate canvases using one clock. The ring pixels and status badge keep their brightness. Each request has its own toggle and fades independently. Selecting a different request transfers the fade and reveals its original message.

## Opening a window from a control

A dialog, popover or menu grows from its invoking control. The same rounded seed opens Search, Settings and New session. Side panels never do: they slide in from their side (see "Side panels"). Register new custom window surfaces with the selectors at the end of `web/src/motion.css`. Native dialogs and auto popovers participate automatically.

`windowMotion.ts` remembers the activation before focus changes, uses the native popover invoker when available, and measures the control and window as the animation starts. A keyboard shortcut uses its toolbar control. A window opened without a recent interaction unfolds in place. CSS moves and expands the rounded clip with the content laid out at its final size. Reduced motion skips the trip.

## The Activity log

The clock in the navigation rail opens the log as a side panel beside the rail and the Sessions
drawer, the window's full height: it slides in from under the rail and back (see "Side panels").
The entries keep their final text metrics. Every entry is a named keyboard-accessible button. Only
the visible rows and a scroll buffer build the full row contents.

The subscription limits popover grows from its ring at the bottom of the rail with the windows' rounded seed. Its surface gathers toward the ring that opened it on close. Reduced motion opens and closes it immediately.

A selected log entry opens the right-hand chat dock. Closing restores the log's scroll position and keyboard focus to the entry.

## Adding motion

1. Say what the motion tells the owner. Pick the keyframe from the vocabulary that says it.
2. Add the rule to the matching section of `motion.css`, inside the media query, using tokens.
3. If the element appears in a list, give it a stagger with `--i` or `:nth-child`, capped.
4. If it is a control, add it to the two control lists at the top of the Motion part (transition,
   press) instead of writing its own.
5. Check it in the demo (`npm run app -- --demo`, or the e2e shots): first paint, the state change
   itself, hover and press, the narrowest panel, and with "Reduce motion" on in System Settings.
6. Run `npm test` and `npm run test:e2e`. Tests that measure a box right after something opens
   call `settled(page)` first (it waits for every finite animation; loops are ignored).

## Room to play

The rules above are about not breaking the desk; they are not a ceiling. Good places for a new
idea, none of them built yet:

- The subagent progress bar filling, and a small burst when the last one finishes.
- Sound is off the table unless the owner asks.

Try an idea in the demo first. If it survives a minute of ordinary use without drawing the eye
away from a card that needs you, it probably belongs.

## The Dock icon

Outside the page, the app's icon in the Dock is the same planet, turning while the app runs
(`electron/dockIcon.ts`, `dockAnimator.ts`; drawn by `electron/planetIcon.ts` from the globe's own
maths). It is a loop of 150 frames drawn once at launch at the Dock tile's real pixel size and handed
to macOS 5 times a second: one turn in 30 s at rest, 15 s at work. Each handover costs a fixed
amount whatever the image's size (about 0.17% of a core in the app, a little in the Dock), so a
faster rate would cost more than the motion is worth; at 5 the app stays under 1%. Its colour says
the canvas's state. Interruption, needs-you and to-look-at take precedence. Active work comes next,
then a green glow for unread completions, then idle. At work the planet turns twice as fast
(`dockTone`, from `shared/attention.ts`). It holds its frame, still tinted,
when "Animate Dock icon" is off, with Reduce Motion, while no window shows, while the screen is
locked or the Mac asleep, and in Low Power Mode or when the Mac runs hot. The bundle's icon
(`npm run icon`) is the loop's first frame at rest, so a quit or a crash changes nothing but the
motion.

## Globes on the board

A project orchestrator's card carries the canvas agent's planet without its rings (58px). It turns,
and its picture follows the size it has on the screen, which is its box times the board's zoom
(nothing on the board is scaled back against the zoom). All of it is `agent/boardGlobes.ts`.

| On the screen | Picture | Motion |
|---|---|---|
| from 36px across (the 58px globe from about 62% zoom) | `detail`: the crisp planet, land, terminator and air | turns, 12 frames a second |
| 22 to 36px (about 38% to 62%) | `simple`: the same ball without its air, at its resting pose | still |
| under 22px (below about 38%) | `dot`: a smooth lit disc, no squares | still |

- **Why these edges.** The squares keep the size they have at 100% (about 1.5 CSS px), so the count
  across is the size. Under about 24 across a coast is a square or two and a turn reads as flicker,
  so the planet holds still; under about 15 the squares no longer make a circle, so it is a disc.
- **The squares do not scale.** The picture is cut again for the size on the screen with the same
  pitch (`boardGrid`): closer, the planet has more squares, not larger ones; further, fewer. Its
  brightness is the same at every zoom, and it is never a shrunken copy of the large picture, which
  shimmers. At 100% it is square for square the idle globe's crisp, ringless picture.
- **No popping.** While the view moves, the picture a globe has is only scaled, by the compositor,
  with the rest of the board. It is cut again when the view has rested for 140 ms (`SETTLE_MS`), or
  on the way once it is 1.5 times off its size (`DRIFT`), then to one of a few shared sizes. A new
  picture cross-fades over the old one in `--t-base`, inside the canvas. A tier is kept 2px past its
  edge either way (`TIER_SLACK`), so a zoom that rests on an edge does not flip between two. The
  globe's box never changes: nothing here moves the layout.
- **Whole pixels at rest.** A pan or a zoom leaves the board at a fraction of a device pixel, where
  the squares would blur into their gaps. Once the view rests, each canvas in view is given its
  picture's exact size and an offset of under half a device pixel (`place`: inline `width`,
  `height` and `translate` on the canvas only), so one of its pixels is one of the screen's.
- **One clock, one loop, one picture.** Every globe shows the same turn, so the planet is drawn once
  a frame for each size in view (one, as a rule) and copied to every globe in view. The loop runs
  only while a turning globe is in view, the window is shown and has focus, and the reader is
  reachable; otherwise nothing is scheduled at all, which is always the case below about 62% zoom.
  The clock is the field's: a globe cut again for another zoom, or scrolled back into view, shows
  the turn the others show, and after a pause the turn carries on from where it stopped. React is
  never told: a globe is one canvas mounted once, with no state and no props.
- **Reduced motion**: one still picture, still the right one for the size, swapped without a fade.
- State is not on the globe. The planet is white in every state, as everywhere; the card's state
  line and chips say what the orchestrator is doing, at every zoom and with motion off.

## Canvas backend moons

The corner planet, rings and moons keep their neutral shading. On the selected planet, one lit
face square starts a soft colour pulse every 720 ms, fading to the backend accent and back over
1.8 seconds. At most three squares pulse at once: violet for Codex, orange for Claude. The
existing visible-frame clock drives them. Reduce Motion keeps every square neutral. Other shown
backends orbit only while their chat is working. Requests remain available in the backend picker's
Recent requests list. Every face and orbit shares the existing visibility and reduced-motion rules.

The selected backend has its own small moon in its accent (orange for Claude, violet for Codex)
in the gap between the ball and the rings, in the rings' plane: once round every `--t-planet-moon`
(16 s), in front of the ball's lower face on the near side and behind it on the far side. It is
drawn on the planet's own LED grid (`moonAt` / `moonLevel` in `shared/planet.ts`): square pixels in the
same grey steps, lit from the same upper left, on the rings' canvas so it keeps full strength while
the face fades. Its squares step from cell to cell as it travels; the grid never moves. It runs on
the globe's frame clock, so it holds still whenever the globe does; Reduce Motion parks it on the
near side.

The moons follow the tilt of the rings on a 24-second orbit. Their targets hold when pointed at
or focused. Picking a moon transfers two snapshots of the painted faces over 420 ms, keeping the
rings fixed. Reduce Motion parks the moons and switches the faces immediately. The selected
planet fades to 24% while its chat is open. Its opaque surface moves with the LED layer, and
the ring and status badge retain their full opacity.
