---
title: "Answers open with an Outcome line; verified needs a check after the last edit"
tags: [chat, outcome, cards]
author: agent
source: session:3865acd2-143d-4bbe-b7af-5379051fda03
created: 2026-12-01
updated: 2026-12-02
pinned: false
---

The owner read a planned-only answer as merged work. Every final answer now opens with `Outcome: <Changed · verified | Changed · unverified | Planned only | Answer only | Blocked>[ · branch X (not merged) | merged to main | released vX | installed vX]`. The format is `ANSWER_FORMAT` in `shared/communicationRules.ts`, and it travels with the rules block. The chat draws that line as a badge (`web/src/outcome/`), and the card shows the same state beside "To look at" or "Done".

`shared/outcome.ts` holds the logic:
- Without a line, it infers the outcome from the turn: no file changes means Planned only or Answer only.
- "Verified" needs a check (tests, typecheck, build, app_verify or screenshot) that passed after the turn's last edit. A claimed "verified" without one shows as unverified, with a note saying why. Commits and pushes don't reset that check.
- Readers strip the line from `lastAnswer`, and the outcome travels as `SessionView.outcome`.

The outcome also picks the card's word and the chat's closing divider (`finishedReason` in `shared/attention.ts`), in this order:
1. Blocked (red, needs you)
2. Plan ready (amber, needs you: the owner chose that a plan waiting for a go-ahead counts). It wins over Asks you: the owner asked for one word, not "Asks you · Planned only".
3. Asks you
4. Answered
5. To look at (changed work only)
6. Unchecked (changed, no passing check; finished, not a request)
7. Done, which is left for work changed and checked.

A delegated turn stays done. An inferred plan needs plain words (plan, proposal, approve…), since it raises the Needs-you count.

The latest finished, writable answer renders labelled questions and suggestions with the widget kit. An explicit option list or a typed answer sends a visible reply to that chat. Sending a suggestion also uses the ordinary chat message path. Older turns retain their original Markdown, so reopening history cannot replay a choice.

A question left open in a finished answer (a `Question:` block, found by `openQuestion()` with the widget kit's own `answerParts` parser) is not just "finished". All three readers derive it from the last answer, so it survives opening the chat: the Claude live tail (`readTail`), the Claude recent reader with no process (`server/engines/recent.ts`) and Codex (DB and rollout). They mark the card `needs_you`/`question` with `askedInAnswer: true`, keep its outcome chip, and clear it on any new owner message. `askedInAnswer` means the turn is over: orchestrator sends, Stop and runs use `holdsTurn` (shared/attention.ts) and `finished` (server/runs/evaluate.ts), never `state === 'needs_you'` alone. A Suggestion alone does not raise it. The old `asksOwner` word match missed a Question followed by a Suggestion, so never give the card and the chat separate question parsers again. ACP readers do not derive it yet.
