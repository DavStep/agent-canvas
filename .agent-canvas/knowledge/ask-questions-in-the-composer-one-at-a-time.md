---
title: "Ask questions in a panel attached above the composer, one at a time, and send all answers together"
tags: [chat, questions, composer]
author: agent
source: session:6820da9d-5bc4-4dd4-9744-b4550719fc69
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

The owner rejected per-question answer boxes in the thread plus a separate suggestion box and composer ghost text: it read as sloppy, and each answer started a turn while other questions were still open. Provider questions (AskUserQuestion, Codex requestUserInput) and the Question paragraphs of a final answer now become one flow in a panel attached to the top of the composer (`web/src/chat/QuestionComposer.tsx`, `questionFlow.ts`), with its own answer field: the owner asked for it to sit outside the message box so the question and the message never read as one, and the message draft is never touched. A question that arrives while the owner is typing stays folded to a one-line notice until pressed. The owner rejected a glass panel with filled option tiles: build it from the project's own references instead. It is the approval card's call (dashed amber edge, amber ring, "Waiting for you", hatched rule, graphite primary; no key hints, and a neutral picked fill, never the purple-tinted --sel-fill), and each option is a Run-picker row led by a 3 × 3 dot plate that lights when picked; Other is such a row, its plate switched on by typing. It shows one question at a time, with and Back, Skip and Next. A Suggestion right after a Question is that question's suggested answer (Tab accepts it). Nothing is sent until the last question; prose answers go as one message (`joinReply`/`splitReply` in `replyParts.ts`). The thread keeps only a read-only record, and every question reads the same there whether the session's own request or a Question paragraph asked it. Do not put answer controls back in the thread.
