# Voice visuals: reference and port

What the voice call and the canvas agent's composer are matched against, and how to check the
match again. The look is voicestage's (github.com/snek-git/voicestage, used with permission; see
NOTICE): its "Panel" call view (web/js/panel.js, web/js/avatar/camo.js, web/css/app.css `.vcp*`)
and its composer (web/js/assistant.js, `.composer`), coloured as in the owner's reference video
of the app voicestage was drawn from.

- `voicestage/dark`, `voicestage/light`: voicestage run locally (`NO_BROWSER=1 uv run main.py`)
  with no key, captured with `capture/ref.mjs` (the "Layer" view and the home composer) and
  `capture/panel.mjs` (the "Panel" view) at 1440 × 900, 2×. `strip-*.png` are frame sequences of
  the pixel globe (12 frames 120 ms apart while speaking; 8 frames 150 ms apart while working).
  All data in them is voicestage's made-up demo (Sam, Wren).
- `pairs/`: one image per state, voicestage on the left and Agent canvas on the right, made with
  `capture/pair.mjs` from `capture/port.mjs`'s screenshots of the hidden demo app.
- `private/`: frames from the owner's reference video. Git ignores them (the recording shows the
  owner's browser and another company's app); they stay on this machine.

To capture Agent canvas again: `npm run build`, then
`node docs/voice-reference/capture/port.mjs "$PWD" /tmp/port` (or add `--installed` to drive
/Applications/Agent canvas.app), then pair with
`node docs/voice-reference/capture/pair.mjs out.png "Title" "voicestage=a.png" "Agent canvas=b.png"`.
