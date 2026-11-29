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
| Exits for side panels (the chat panel, the preview, the project explorer), and "it just opened" | `web/src/useLingering.ts` (`Lingering`, `useLingering`, `useArriving`) plus `.is-closing` and `.is-*-opening` in `motion.css` |
| How far open a side is: the chat panel's column, a dock's width | `--panel-open` and `--dock-open`, registered in `web/src/theme.css`, used in `app.css`, `chat.css`, `explorer.css` |
| The canvas agent's ball leaving its rings to become its panel, and flying home into them | `web/src/agent/morph.ts` (the frames and the layer), `web/src/agent/useOrbFlight.ts` (when, and what the page hides meanwhile) |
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
| `--t-panel` 320 ms, `--t-panel-exit` 200 ms | | a side panel travelling its own width in and out; the exit must match `PANEL_EXIT_MS` in `useLingering.ts` |
| `--stagger` 34 ms | | delay per card; zones use 55 ms; both are capped (10 cards, 8 zones) |
| `--stagger-row` 16 ms | | delay per row in a list (the explorer's tree, the Git changes, the activity log), capped at 10 rows, so the last row starts within 160 ms |
| `--t-wait` 160 ms | | how long a read may take before the page says it is loading; see "Lists and loading" |
| `--t-stage-light` 4 s, `--t-call-breathe` 2.8 s | | how long a voice call's light stays on what it points at before it fades out (`STAGE_LIGHT_MS`), and its status dot breathing while it listens |
| `--t-globe-turn` 20 s, `--t-globe-working` 8 s | | one turn of the agent's idle globe at rest, and while the agent works (read by `agent/idleGlobe.ts`) |

Exits are always shorter than entrances. Nothing the owner is waiting on takes longer than about
400 ms; the view's trip is 360 ms (`GLIDE_MS`). The one longer thing is the agent's ball's flight
(460 ms out, 500 ms home of which the last third is its landing, `FLIGHT_MS` in `morph.ts`), and the panel under it takes typing from the
first frame.

## The vocabulary

Reuse these keyframes before writing a new one.

| Keyframe | Says | Used by |
|---|---|---|
| `card-in`, `zone-in` | this is new on the desk | cards that are really new (staggered), zones |
| `card-out` | this left the desk | the copy a removed card leaves behind |
| `rise`, `drop-in`, `step-in`, `reveal` | this row arrived (from below, above, the left, or unfolded) | thread items, waiting tags, tool rows and live calls, opened details, a finished turn's Process opening (it folds back with `process-fold` over `--t-exit`, `PROCESS_EXIT_MS` in `Thread.tsx`; reduced motion: it opens and closes at once) |
| `bubble` | you sent this | your own message |
| `menu-in`, `dialog-in` / `dialog-out`, `toast-pop` | a surface opened or closed | menus (the panel header's thread menu under "New thread ⌄" and its "⋯" menu, the top bar's update panel), dialogs, undo toast |
| `panel-in` / `panel-out` | the panel came into focus, or left | the chat panel, on top of the slide its column gives it |
| `dock-in` / `dock-out` | a dock opened beside the canvas, or closed | a preview docked left, the project explorer and the file opened beside it: the width eases, so the canvas gives way (the preview beside the chat does the same with a transition, see "Side panels") |
| `unfold`, `turn-in` | this opened under its heading | the preview's controls, and the chevron that closes them |
| `turn` | asked again | the explorer's Reload arrow, once for each press |
| `pop` | this number changed | zone count, the top bar's "need you" chip (keyed by its words) |
| `wake`, `settle` | this control is now live or chosen | Send and Start becoming ready, the chosen segment or option |
| `ripple`, `ask-ring` | look here, once | a card turning needs-you or done, an approval arriving |
| `halo` | still waiting on you | needs-you cards, for as long as they wait |
| `breathe` | still going | Stop while a turn runs; a running tool call's dot (the row itself stays still: no bar, no glow); the Git button whose action is running; the shapes standing in for a list that is still being read |
| `link-flow` | the session this waits for is still working | a link line's dash, flowing toward the card that waits (docs/links.md); still once done, under reduced motion, and when the reader is stale |
| `nudge` | that did not work | error lines |
| `stage-light` | the voice call is talking about this | the light a voice call puts on a card, zone, note or preview it points at: a hairline `--stage-edge` and a soft `--stage-glow` that swells as it lands, holds, and fades out over `--t-stage-light`, when the light goes out (also when the owner clicks it, and when the call ends; never a thick outline or a side stripe). No arrow or pointer mark: the view gliding there and the glow are the whole cue (voice/StageOverlay.tsx) |
| The globe button | hover | the globe button is the bare pixel globe on the canvas (no fill, edge or shadow), 64px (`BUTTON_GLOBE`) in a round 72px hit area, its pixels re-cut at that size (about 2 CSS px each, so more pixels, not larger ones): hover brightens it, grows it a touch and strengthens its glow over `--t-base` (a soft grey glow at rest, the state's hue a little stronger otherwise); press gives as other small controls do. Its state is never an outline and never a tint of the planet, which stays white: a soft radial glow behind the globe (strongest at the centre, gone before the rim) in the state's colour: working the highlight, needs you amber, to look at purple, replied green, interrupted calm red, idle none. A change of state crossfades over `--t-slow` (registered `--orb-tone`, `--orb-glow` in agent.css); with reduced motion it changes at once. The Dock icon follows the same rule (electron/planetIcon.ts, dockAnimator.ts): a white planet on the dark tile, the state a radial glow on the tile brightest behind it, crossfading in 4 images over 280 ms while it may move. Needs you and interrupted add a "!" badge; replied and to look at carry no mark |
| The idle globe | the canvas agent is here; turning faster, and its brightness breathing, while it works | every globe in the app is this one, scaled (agent/idleGlobe.ts, agent/IdleGlobe.tsx): the globe button's orb (in every state, needs-you included, white, its state a glow behind it: see the globe button), the top bar's mark (tinted amber while something needs the owner, purple when there is something to look at, green when all that waits is done, turning faster while sessions work), the canvas agent's empty chat, and a call's avatar. A planet of square pixels on whole device pixels, monochrome in `--orb-ink`, about 30 fps on one 2D canvas, about one pixel per 2 CSS px (at most 36 across the ball). It reads as a ball (agent/sphere3d.ts): seen in perspective, lit from the upper left with a soft terminator, its squares dimmer and a device pixel smaller at a time toward the rim, a faint atmosphere on the lit rim (left out below 20 pixels across), turning steadily about a leaning axis. Round it run rings like Saturn's in its equator, so the ball and the rings lean together: the whole planet is turned about 25° on the screen (`ROLL`, its axis to the upper left) and seen from about 24° above the rings' plane (`TILT`), so they show as an open ellipse rising from lower left to upper right. A few concentric bands of dots (a faint inner band, the bright broad one, the Cassini gap, the outer band; two bands with a wider gap below 34 pixels across), brighter toward the viewer and the light, dark where the ball's shadow falls on them; their near half crosses in front of the ball (the ball shows dimmed through it), their far half is hidden where the ball covers it, and their shadow lies across the face in a faint band beside them. They read as their own body: a dark gap of at least 0.4 radii (`RING_CLEARANCE`) between the ball's rim and their inner edge, finer dots than the ball's in their own, slightly cooler ink (`--orb-ring-ink`, mixed from `--orb-ink`, so a tint of the ball tints them too), and a crisp edge where the near half crosses the ball (a cell is the ring's or the ball's). Their particles orbit against the ball's turn and faster: the bright band `RING_SPEED` (2.5) times the ball's pace, at rest or at work, the inner bands a little faster and the outer slower (every band 2 to 3 times), clumps drifting round and bright specks riding the orbit, twinkling a little. The ringed canvas reaches past the globe's box (about 4 times its size, `RING_SPAN`) and takes no clicks, so a button's hit area and badges stay as they were; the globe button's globe (and the Log button above it, which it lines up with) stands 34px in from the workspace's edge, and the top bar's mark keeps a little room either side, so the rings are never cut off. In a call the rings brighten gently with the owner's voice (the mic level, eased over 0.25 s); the planet itself follows the call: working while the agent thinks, acts or speaks, at rest while it listens. It is the one loop that runs at rest, so it stays slow, small and white, never takes a state colour (the glow behind the agent's orb and its badge do: agent.css), and stops when it is out of view, the window is hidden, the reader is stale, or a call's globe covers it. Reduced motion draws one still frame, rings included: no orbit or drift, the specks held where they are, and the rings do not follow the voice |
| Settings → Voice's voice cards | hover, picked, downloading | a local voice's card fills faintly on hover (`--row-hover`) and fills with `--sel-fill` when picked, its dot ringed in `--highlight` (no edge stripe); picking it gives as wide rows do (scale 0.985), its Preview button as small controls do. The download's bar fills its width over `--t-base` between progress updates (voice.css `.voice-progress`). Reduced motion: no transitions, the same fills |
| The pixel globe | the call is listening, thinking or speaking | the voice call's avatar by default: the idle globe above, with its ring, at the call's size (voice/LetterGlobe.tsx `CallAvatar`), docked in the panel and in full view; while a call is on, the globe button shows it too (the same canvas, its ring following the voice). It turns faster while the agent works and holds its resting pace while it listens |
| The composer's light | a composer's microphone is listening: dictating into a chat, or a call's line open and not muted | a soft spectral dome rising from the composer's bottom edge, centred, blue-white at its core out through teal, green and amber to a red halo, warmer to the left and pinker to the right (chat.css `.cp-glow`, colours `--glow-*`). It follows the microphone's level (voice/micLevel.ts: the listener's meter, the realtime call's own, or a preview's script): one frame loop in chat/ComposerGlow.tsx eases a beam toward the level, rising in about 60 ms and falling in about 300 ms, and sets only the dome's scaleY (from its foot), its opacity and its core's opacity, with a sideways drift of a few pixels. Silence is a faint sliver; loud speech fills about 60% of the box's height and reaches its bottom corners. Off it fades with the beam and the loop stops; it skips frames while the window is hidden. Reduced motion holds a small still glow while listening |
| A composer's status line | there is something to say: Working, Waiting for you, Listening | fades in over `--t-base`; the dot breathes with the call's while listening |
| The letter globe | the call is listening, thinking or speaking (picked in Settings → Voice) | the voice call's avatar in its layer and, smaller, in the globe button (voice/letterGlobe.ts): pace and ripple follow the call's phase; reduced motion draws still frames on change, no particles |
| Provider portraits | idle, working, or attending to the pointer | hovering the card turns the portrait toward the viewer and pauses typing at the computer until the pointer leaves |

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
   change size, each in a way that costs one cheap layout a frame: the page's panel column and a
   dock's width (see "Side panels"), and one small row that folds (see "Folding").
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
   The first framing of a fresh board is instant. A hidden window, or reduced motion, jumps.
7. **Exits need help.** Surfaces unmount when closed, so an exit needs one of two things. A
   surface that closes itself (a dialog, a row with its own ×) uses `useClosing(onClose)`: it sets
   `closing`, the surface takes `.is-closing`, and `onClose` runs after `EXIT_MS`. A surface the
   page's state opens and closes (a side panel: Esc, ×, Back, another chat, its session gone) is
   wrapped in `Lingering` instead; see "Side panels". Small things (menus, toasts) just go.
8. **Reduced motion keeps the information.** Everything that moves is inside the media query; the
   amber edge, the state line and the selection outline say the same thing without it. Do not put
   meaning only in a motion.
9. **Stale means still.** Anything that looks live gets a line in the Quiet block. A canvas that
   animates itself (the idle globe) cannot be stopped from CSS: it watches `.app` for `.is-stale`
   and holds its frame, and the Quiet block says so in a comment.
10. **Colour keeps its job.** Amber is "needs you", green is live or done, the highlight (purple)
   is focus and selection. Glows follow the same rule: the composer's focus ring is the highlight,
   an approval's ring is amber.

## Side panels

The chat panel, a docked preview and the project explorer open beside the canvas, and the canvas
gives way. All three work the same way.

- The chat reserves its column once when opened. Its own transform and opacity carry the entrance. The Sessions sidebar folds when the space beside the chat is narrow. Dragging the chat edge updates the column directly. The preview and explorer still use their registered width properties.
- **Entering is opening, not appearing.** The entrance plays only while `.app` carries
  `.is-panel-opening`, `.is-preview-opening` or `.is-explorer-opening` (`useArriving`, about one
  entrance long). One chat taking another's place in an open panel is not an opening: the panel
  stays, and the new header and conversation, which are keyed by the chat, fade and rise in.
  The same goes for a preview that follows the chat to another session, and for the explorer
  moving to another zone's folder.
- **Leaving is lingering.** `Lingering` (or `useLingering`) keeps the last element it drew for
  `PANEL_EXIT_MS` with `closing` set; the component adds `.is-closing` and `inert`, and the exit
  keyframes run on the real element with the scroll place and draft it closed with. The page's
  state has already moved on: focus is back on the canvas, the hash is clear, and tests see no
  panel by role. A panel reopened while it leaves is the same element, no longer closing. With
  reduced motion nothing lingers.
- **The preview beside the chat slides out from under it.** The header's preview toggle (or
  ⇧⌘P) opens it; it starts collapsed for every session. Docked right it keeps its whole width:
  `--dock-open` sets how much room it takes and how much of it the clip shows, so it comes out
  from the chat's edge while the canvas gives way, and goes back under it, shorter, when closed.
  It is a transition on `--dock-open` (entering from `@starting-style` while `.app` is
  `.is-preview-opening`), not keyframes, so a toggle pressed mid-way turns it round from where
  it is.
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
- **A base animation stays first in the list.** `.explorer` fades in when another zone's folder
  takes its place, and docks in when it opens. The opening rule lists `fade-in` first and
  `dock-in` second; with `dock-in` alone, `fade-in` would be a name new to the element the moment
  `.is-explorer-opening` goes, and the whole explorer would fade in a second time (rule 4).

## Folding

One row changes height, outside the board: the preview's controls (`#pv-options`). It eases
between `0` and its own height with `interpolate-size: allow-keywords`, clipped only while it
moves. It is `hidden` when folded, so its way out is a transition with `display … allow-discrete`
and its way in the `unfold` keyframes. Do not fold anything inside a zone this way.

## The shared-element morph

Pressing the agent's globe (or ⌘J) from the bare canvas does not slide a panel in: the ball alone
leaves its rings and becomes the panel, and closing sends it home into them. Its rings and landing belong to the globe. The Activity log uses the shorter gesture below.

- **The rings stay; only the ball flies.** While the agent's panel is open, and while the ball is
  in the air either way, the button is a socket (`.agent-orb.is-socket`, `socket` in
  `AgentButton`): `idleGlobe.ts` draws its rings alone, whole (`setBall(false)`), at 0.36 opacity,
  still orbiting; the state's glow and badge go with the ball. The rings answer the ball on the
  flight's own clock, never after it (`ringKeyframes`, `rippleKeyframes` in `morph.ts`, played by
  `fly` beside the layer and reversed with it): opening, they dim as the ball lifts off, done by
  `RING_LIFT`; closing, they hold dim, wake from `RING_WAKE` (60%), are full at contact (`DOCK`) and
  swell a touch with the landing's squash, while a faint ripple runs out from the socket at that
  same moment and fades with the wobble. Their own CSS fade stands aside while `.app[data-morph]`
  is set. A call's globe never leaves.
- **One layer, measured once (FLIP).** `useOrbFlight` reads the ball's box (its 64px globe, not
  the hit area) and the panel's (the panel's final place is worked out, since its column is still
  opening), then `fly` appends one fixed layer to `body`: a surface laid out at the panel's size
  and the ball, a ringless idle globe of its own that keeps turning in flight. Only `transform`,
  `border-radius`, `border-width` and `opacity` change after that; nothing on the page is measured
  again.
- **The frames are computed, not eased between two ends.** `flightFrames` samples the flight
  about once a frame: the centre follows a bowed path (a quadratic curve, `BOW`), the size grows
  by ratio so it stays a small round thing for most of the trip and blooms on arrival, and the
  corners and border are divided by the scale so they stay round and a pixel wide. The surface
  shows only once it is clearly larger than the ball (`BLOOM`), so the ball leaves and lands
  bare. The ball is drawn out along its way by its speed (`STRETCH_PER_SPEED`, at most 20%,
  turned to its path and back so the planet itself never turns), and rides the surface to where
  the panel draws its own globe beside the title. Home, the surface holds while the panel's
  content fades on it, gathers into the ball, and the ball flies home still moving
  (`ARRIVAL_SPEED`), reaching its socket at `DOCK`; then it runs on past it by up to
  `OVERSHOOT_PX` along its way in, squashes (`SQUASH`), springs back a touch short and wobbles
  round again (`settle`), ending exactly in place.
- **The real things are swapped in under it.** While the layer flies, `.app[data-morph]` hides
  the panel's surface and content; the panel is laid out and focused throughout, so typing works
  from the first frame. On landing the layer is removed in the same step the real surface shows
  (`flushSync`), its content fades in, and the layer's ball stays a moment over the panel's own
  globe. Going home, the leaving panel (a lingering one) stays put as `fixed` while its column
  closes around it.
- **Interruptions turn it round.** The page's state changes at once, as always; only the layer
  is in the air. Closed again before it lands, or opened again on the way home: the same
  animations are reversed from where they are (`back`, `open`). A session taking the panel
  mid-flight cancels the layer there and then. A new flight clears any layer left (its ball
  stopped), and a timer lands one whose frames stopped coming, so nothing can be left over the
  page.
- **When it does not fly.** A panel already open only swaps its content; the ball is away while
  the agent's chat is in it. Reduced motion, or a page without the button, flies nothing: the
  panel fades in, the ball leaves its rings in place, and the rings fade between full and dimmed.

## Opening a window from a control

A dialog, popover or menu grows from its invoking control. The same rounded seed opens Search, Settings, New session, the Activity log, and the explorer. Register new custom window surfaces with the selectors at the end of `web/src/motion.css`. Native dialogs and auto popovers participate automatically.

`windowMotion.ts` remembers the activation before focus changes, uses the native popover invoker when available, and measures the control and window as the animation starts. A keyboard shortcut uses its toolbar control. A window opened without a recent interaction unfolds in place. CSS moves and expands the rounded clip with the content laid out at its final size. Reduced motion skips the trip.

## The Activity log

The clock in the navigation rail lends a drop to the log. A small fixed contour stretches across the gap, pinches off,
and meets the returning surface on close. The native popover reveals a rounded clip over 360 ms
and gathers over 220 ms. Display and top-layer removal wait for the closing clip. The entries
keep their final text metrics. Every entry is a named keyboard-accessible button. Only the
visible rows and a scroll buffer build the full row contents.

The subscription limits popover uses the same reveal at the bottom of the rail. Its surface gathers toward the ring that opened it on close. Reduced motion opens and closes it immediately.

For a longer trip, use one recognizable mark at both ends. A log entry lends its portrait to the
chat header along a shallow arc, then the panel opens outward from the mark. The return is shorter
(275 ms versus 395 ms). It restores the selected entry's scroll position and focus before the
portrait lands. Selecting another chat from a card, sidebar row or log entry sends its portrait into the existing panel. Closing returns it to the source. A log entry also restores the log’s scroll position and keyboard focus.

Keep the travel and surface reveal independent. Measure both ends once, give the compositor
transform, opacity and rounded inset frames, and leave the content at reading size. The real chat
can receive input during the trip. A reversal reuses the flying layer. Resizing or requesting
reduced motion settles it immediately. The board gives up its column when the surface lands.
Use this for another transition when the destination has a visible place for the source mark,
such as a thumbnail opening its image viewer.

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
the canvas's state, the most pressing first: interrupted red, needs-you amber, to-look-at purple;
at rest and at work it stays white, at work turning twice as fast (`dockTone`, from `shared/attention.ts`). It holds its frame, still tinted,
when "Animate Dock icon" is off, with Reduce Motion, while no window shows, while the screen is
locked or the Mac asleep, and in Low Power Mode or when the Mac runs hot. The bundle's icon
(`npm run icon`) is the loop's first frame at rest, so a quit or a crash changes nothing but the
motion.
