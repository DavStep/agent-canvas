# Keeping Agent Canvas responsive over long sessions

The lag investigation turned up three different costs. Closed chats could retain state. Long tool results could allocate many times their size while a chat opened. An idle canvas could keep the GPU busy even with a stable heap. Measure each separately when changing these paths.

## What each component owns

| Path | Behaviour to preserve | Regression coverage |
| --- | --- | --- |
| Chat subscriptions | The last subscriber releases the stream translator and its partial run. A failed read-only open releases the tracked thread and starts no poll. A running turn can continue after its panel closes. | `electron/chats.test.ts`, `server/agui/agui.test.ts`, `server/engines/codex/engine.test.ts` |
| Saved and live tool output | Keep the final 262,144 UTF-16 code units, with the trim marker and dropped count. Apply the limit before buffering older items and before forwarding large updates to Electron. Normal deltas stay incremental. Keep the provider’s transcript intact. | `server/engines/chatLog.test.ts`, `server/engines/claude/history.test.ts`, `server/engines/codex/engine.test.ts` |
| ACP agents | When a closed, idle agent that supports history replay stops, release its transcript and reload from the agent on reopen. Keep the transcript for resume-only agents and agents without replay. Route early notifications only while sessions are registering. | `server/engines/acp/engine.test.ts` |
| Claude history | Read backwards by byte offset. Collect the chunks of an unfinished JSONL record and join them once. Preserve UTF-8 across boundaries and keep tool calls paired with results across pages. | `server/engines/claude/history.test.ts` |
| Card and file caches | Use a fixed-size digest for answer lookup and Codex change detection. Detach short preview strings from large source strings. Bound transcript lookup hints and project ignore rules. A live card keeps its last known title when a later transcript window contains no title. | `server/adapter/look.test.ts`, `server/adapter/transcript.test.ts`, `shared/recentCache.test.ts` |
| Idle discovery | Reconcile Claude’s directory index periodically and update changed paths from filesystem events. Reuse Codex per-thread cursors when polling unchanged history. Scope the caches to the sessions being tracked. | `server/engines/recent.test.ts`, `server/adapter/codex.test.ts` |
| Session artifacts | Main keeps counts for every card and at most three sessions' whole records (diffs, plan, comment threads); the rest are written and let go. Records are read only for sessions on the canvas. The page keeps counts only: a viewer's plan, diff, thumbnails and threads live in the open chat and are dropped when it closes. A push redraws only the cards whose counts changed. | `server/artifacts/store.test.ts` (memory), `web/src/artifacts/blocks.test.ts` (counts on the page) |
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
