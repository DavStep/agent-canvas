// A prose question has no provider callback. The owner's reply quotes each question, a blank
// line, then its answer; several answered together follow one another in the same message.
// Track those replies across turn boundaries.
import type { ChatItem } from '../../../shared/chat.ts';
import { answerBody, answerParts, type AnswerPart } from '../../../shared/outcome.ts';
import { finalAnswer } from '../../../shared/finalAnswer.ts';

type Assistant = Extract<ChatItem, { kind: 'assistant' }>;
const parsed = new WeakMap<Assistant, AnswerPart[]>();
export function partsOf(item: Assistant) {
  let parts = parsed.get(item);
  if (!parts) { parts = answerParts(answerBody(item.text)); parsed.set(item, parts); }
  return parts;
}

/** For each part, the question it belongs to: a Suggestion right after a Question is the
    suggested answer to that question; every other part belongs to none (-1). */
export function pairedTo(parts: AnswerPart[]): number[] {
  return parts.map((part, i) => part.kind === 'suggestion' && i > 0 && parts[i - 1]!.kind === 'question' ? i - 1 : -1);
}

// Also the persisted draft ID. A prose question belongs to the assistant item and its
// position among *all* answer parts, including suggestions and ordinary Markdown.
export const proseQuestionId = (item: string, part: number) => JSON.stringify([item, part]);

export interface OpenChoice { item: string; part: number; question: string; options: string[]; suggestion?: string }

/** A reply to one or more questions: each question's text, a blank line, its answer, read back
    in the order written. Null when the message does not start with one of the questions. */
export function splitReply(text: string, choices: OpenChoice[]): { choice: OpenChoice; answer: string }[] | null {
  const out: { choice: OpenChoice; answer: string }[] = [];
  const left = [...choices];
  let pos = 0;
  while (pos < text.length) {
    const hit = left.filter(c => text.startsWith(c.question + '\n\n', pos)).sort((a, b) => b.question.length - a.question.length)[0];
    if (!hit) break;
    left.splice(left.indexOf(hit), 1);
    const start = pos + hit.question.length + 2;
    let end = text.length;
    for (const c of left) {
      const at = text.indexOf('\n\n' + c.question + '\n\n', start);
      if (at >= 0 && at < end) end = at;
    }
    out.push({ choice: hit, answer: text.slice(start, end) });
    pos = end + 2;
  }
  return out.length ? out : null;
}

/** The one message that answers several prose questions: the inverse of splitReply. */
export function joinReply(answers: { question: string; answer: string }[]): string {
  return answers.map(a => a.question + '\n\n' + a.answer).join('\n\n');
}

export function threadReplies(items: ChatItem[], resting: boolean) {
  const sources = new Set<string>();
  const replies = new Map<string, string>();
  const answered = new Map<string, Map<number, string>>();
  let choices: OpenChoice[] = [];
  let suggestions: string[] = [];
  let start = 0;
  const mark = (choice: OpenChoice, answer: string) => {
    const map = answered.get(choice.item) ?? new Map<number, string>();
    map.set(choice.part, answer); answered.set(choice.item, map);
  };
  for (let end = 0; end <= items.length; end++) {
    const next = items[end];
    if (next && next.kind !== 'user') continue;
    if ((next || resting) && end > start) {
      const finals = finalAnswer(items.slice(start, end));
      if (finals.every(i => !i.streaming)) for (const item of finals) {
        const parts = partsOf(item);
        const pairs = pairedTo(parts);
        const asked = new Map<number, OpenChoice>();
        parts.forEach((part, index) => {
          if (part.kind === 'markdown') return;
          sources.add(item.id);
          if (part.kind === 'question') {
            const choice: OpenChoice = { item: item.id, part: index, question: part.text, options: part.options };
            asked.set(index, choice);
            choices.push(choice);
          } else if (pairs[index]! >= 0) asked.get(pairs[index]!)!.suggestion = part.text;
          else suggestions.push(part.text);
        });
      }
    }
    if (next && !next.questionAnswers) {
      const quoted = splitReply(next.text, choices);
      if (quoted) {
        replies.set(next.id, quoted.map(q => q.answer).join('\n\n'));
        for (const { choice, answer } of quoted) mark(choice, answer);
        choices = choices.filter(c => !quoted.some(q => q.choice === c));
      } else {
        // A message can also be an option verbatim. Only a unique option identifies a question;
        // identical options are ambiguous on the wire and leave their questions open.
        const offered = choices.filter(q => q.options.includes(next.text));
        if (offered.length === 1) {
          mark(offered[0]!, next.text);
          choices = choices.filter(choice => choice !== offered[0]);
        } else if (offered.length) { /* ambiguous: keep every question open */ }
        else if (suggestions.includes(next.text)) suggestions = suggestions.filter(s => s !== next.text);
        else {
          sources.clear();
          choices = [];
          suggestions = [];
        }
      }
    }
    start = end + 1;
  }
  return { sources, answered, replies, open: resting ? choices : [], suggestions: [...new Set(suggestions)] };
}
