---
title: "Ask questions in the composer, one at a time, and send all answers together"
tags: [chat, questions, composer]
author: agent
source: session:6820da9d-5bc4-4dd4-9744-b4550719fc69
created: 2026-12-09
updated: 2026-12-09
pinned: false
---

The owner rejected per-question answer boxes in the thread plus a separate suggestion box and composer ghost text: it read as sloppy, and each answer started a turn while other questions were still open. Provider questions (AskUserQuestion, Codex requestUserInput) and the Question paragraphs of a final answer now become one flow in the composer (`web/src/chat/QuestionComposer.tsx`, `questionFlow.ts`). It shows one question at a time with options as Run-picker rows, the field for a typed answer, and Back, Skip and Next. A Suggestion right after a Question is that question's suggested answer (Tab accepts it). Nothing is sent until the last question; prose answers go as one message (`joinReply`/`splitReply` in `replyParts.ts`). The thread keeps only a read-only record. Do not put answer controls back in the thread.
