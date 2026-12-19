# Keeping Agent Canvas responsive over long sessions

The lag investigation turned up three different costs. Closed chats could retain state. Long tool results could allocate many times their size while a chat opened. An idle canvas could keep the GPU busy even with a stable heap. Measure each separately when changing these paths.

## What each component owns

| Path | Behaviour to preserve | Regression coverage |
| --- | --- | --- |
| Composer drafts | Keep at most 20 closed, settled drafts and 42 MiB of ASCII image data URLs between them. Count failed sends. Active editors and pending sends stay live. Releasing an editor before or after acknowledgement preserves the same next draft. | `web/src/chat/composerDraft.test.ts` |
| Chat subscriptions | The last subscriber releases the stream translator and its partial run. A failed read-only open releases the tracked thread and starts no poll. A running turn can continue after its panel closes. | `electron/chats.test.ts`, `server/agui/agui.test.ts`, `server/engines/codex/engine.test.ts` |
| Saved and live tool output | Keep the final 262,144 UTF-16 code units, with the trim marker and dropped count. Apply the limit before buffering older items and before forwarding large updates to Electron. Normal deltas stay incremental. Keep the provider’s transcript intact. | `server/engines/chatLog.test.ts`, `server/engines/claude/history.test.ts`, `server/engines/codex/engine.test.ts` |
| ACP agents | When a closed, idle agent that supports history replay stops, release its transcript and reload from the agent on reopen. Keep the transcript for resume-only agents and agents without replay. Route early notifications only while sessions are registering. | `server/engines/acp/engine.test.ts` |
| Claude history | Read backwards by byte offset. Collect the chunks of an unfinished JSONL record and join them once. Preserve UTF-8 across boundaries and keep tool calls paired with results across pages. | `server/engines/claude/history.test.ts` |
| Card and file caches | Use a fixed-size digest for answer lookup and Codex change detection. Detach short preview strings from large source strings. Bound transcript lookup hints and project ignore rules. A live card keeps its last known title when a later transcript window contains no title. | `server/adapter/look.test.ts`, `server/adapter/transcript.test.ts`, `shared/recentCache.test.ts` |
| Idle discovery | Reconcile Claude’s directory index periodically and update changed paths from filesystem events. Reuse Codex per-thread cursors when polling unchanged history. Scope the caches to the sessions being tracked. | `server/engines/recent.test.ts`, `server/adapter/codex.test.ts` |
| Session artifacts | Main keeps counts for every card and at most three sessions' whole records (diffs, plan, comment threads); the rest are written and let go. Records are read only for sessions on the canvas. The page keeps counts only: the open chat loads evidence on a revision change, requests unified diffs when file changes expand, and drops the record when the chat closes. A push redraws only the cards whose counts changed. | `server/artifacts/store.test.ts` (memory), `web/src/artifacts/blocks.test.ts` (counts on the page) |
| Canvas rendering | Keep idle portraits static and avoid rendering effects on offscreen zones. Check graphics-helper CPU while the board is still whenever changing animation or glass effects. The board's globes turn from one clock: one picture of the planet a frame for every globe in view, no frame or timer while none turns (out of view, zoomed out to a still picture, window hidden or without focus, reduced motion), and no React commit while they turn. | `web/src/agent/boardGlobes.test.ts`, `web/src/agent/BoardGlobe.dom.test.ts`. See [motion guidance](motion.md) and the installed-app check below. |

## Reproductions

The Claude history regression writes a 4 MiB tool result between two prompts. The old reader copied about 38 MiB through buffer concatenation and returned the entire result. The fixed reader copied about 4 MiB and returned 262,169 code units including the marker. The test counts copied bytes so it also catches regressions on fast machines.

The preview regression creates 160 distinct 350,000-character answers in an isolated Node process. Each supplies one short localhost URL. Keeping slices of those answers retained about 54 MiB after garbage collection. Detaching the previews and using digest keys brought the measured increase below 1 MiB. The test allows 12 MiB for runtime variation.

This command runs both reproductions and the chat lifecycle checks.

```sh
npm test -- server/adapter/look.test.ts server/engines/claude/history.test.ts server/engines/codex/engine.test.ts server/engines/chatLog.test.ts server/engines/acp/engine.test.ts electron/chats.test.ts server/agui/agui.test.ts
```

## Checking the installed app

Use the single installed copy and the real canvas. Record the installed version, visible zones, open chats and active turns. Give the board a minute to settle, then sample main, renderer and graphics-helper CPU and memory for the same interval. Open a saved chat with long tool output, page back, close it and return to the same viewport. Repeat that cycle and compare its settled endpoints. In Activity Monitor, also record system memory pressure and swap.

Opening history can temporarily allocate a whole provider record. Displayed pages and inline images also consume memory while open. A rising post-close heap across identical cycles warrants a retaining-path inspection. Sustained idle CPU with a stable heap warrants checking polling and compositor work. Record results from the installed build separately from synthetic tests.

## Large-board and streaming checks

Use a production web build in plain headless Chromium for a repeatable renderer comparison. Feed the preload boundary fresh structured clones. Pin the viewport, zone positions and starting zoom. Verify the target card opens the expected transcript by counting its messages. A folder coordinator can be the first card in the DOM.

- Record renderer task time, layout and paint alongside frame intervals. A geometry getter can spend most of its sampled time forcing pending layout. Card glides need the new positions after a slot, fold, drag or zone changes. A title-only snapshot needs no position reads. The full-page regression in `web/src/chatPanel.test.ts` checks both cases.
- A board that fits on screen can still contain partially visible zones. Observe the cards as well as their zones. The working plate uses one eight-frame strip, and an active portrait repaints its own layer. Check renderer **and GPU-process CPU** when changing these effects. Compare every working frame and the reduced-motion still.
- Let Chromium size the composer with `field-sizing: content`. Resetting its inline height and reading `scrollHeight` on every edit forces layout before the next frame. The headless dock check in `web/src/agent/chatMotion.browser.test.ts` covers growth, the viewport cap and shrinking after clear.
- Count status-file reads on a warm poll. One Store owns the validated status records for its listed session files. Replacement, change notifications, torn reads and deletion invalidate entries. A successful transcript lookup already has the modification time. Coverage lives in `server/adapter/sessionFiles.test.ts`, `server/adapter/transcript.test.ts` and `server/store.test.ts`.
- Benchmark the engine applying chunks and the event hub on its own. With eight 600-item chats, repeatedly looking up the same message from the start of its history dominated the engine path. Keep the append cursor with the immutable array that established it. Prepend and reset start a fresh lookup, and closed chats release their arrays. `server/engines/chatLog.test.ts` counts historical ID reads.

For a ten-minute sample, keep the same board open for five minutes, then open the long chat for five. Record JS heap and resident memory separately. In a headless pass, measure Node with the real Store polling temporary session files. Report Node, the browser main process and the tab renderer individually.

### Long conversations

- Record Chromium's `UpdateLayoutTree` element counts while typing into a 600-item chat. A controlled textarea updates its text node. An ancestor `:has()` selector can invalidate thousands of unrelated descendants for every key. Resize handles and the artifact viewer mark their containers only while active. Check cancellation and unmount as well as normal close.
- Compare keydown to the next animation-frame callback and to the end of the first subsequent main-thread Paint separately. Neither measures monitor presentation. Keep animations running during timings. Use a separate reduced-motion pass for still comparisons.
- Stream both text and command output past the existing tail limit. Measure the engine alone, the engine plus ChatHub, and the renderer separately. Main can reuse an already-applied array only while the mirror has the same previous array. Local notes require applying the delta separately. Verify the retained string and count against a fresh cap after a replacement and after history replay.
- During a running turn the thread can reuse analysis through the last prompt only while every earlier item is identical. Upserting a previous decision and prepending history must refresh the analysis. Provider questions always use the current transcript.
