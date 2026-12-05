// A prose question has no provider callback. The canonical owner message quotes the
// question, a blank line, then the answer. Track those replies across turn boundaries.
import type { ChatItem } from '../../../shared/chat.ts';
import { answerBody, answerParts } from '../../../shared/outcome.ts';
import { finalAnswer } from '../../../shared/finalAnswer.ts';

type Assistant = Extract<ChatItem, { kind: 'assistant' }>;
const parsed = new WeakMap<Assistant, ReturnType<typeof answerParts>>();
export function partsOf(item: Assistant) {
  let parts = parsed.get(item);
  if (!parts) { parts = answerParts(answerBody(item.text)); parsed.set(item, parts); }
  return parts;
}

export function threadReplies(items: ChatItem[], resting: boolean) {
  const sources = new Set<string>();
  const replies = new Map<string, string>();
  const answered = new Map<string, Set<number>>();
  let choices: { item: string; part: number; question: string; options: string[] }[] = [];
  let suggestions: string[] = [];
  let start = 0;
  for (let end = 0; end <= items.length; end++) {
    const next = items[end];
    if (next && next.kind !== 'user') continue;
    if ((next || resting) && end > start) {
      const finals = finalAnswer(items.slice(start, end));
      if (finals.every(i => !i.streaming)) for (const item of finals) {
        partsOf(item).forEach((part, index) => {
          if (part.kind === 'markdown') return;
          sources.add(item.id);
          if (part.kind === 'question') choices.push({ item: item.id, part: index, question: part.text, options: part.options });
          else suggestions.push(part.text);
        });
      }
    }
    if (next && !next.questionAnswers) {
      const quoted = choices.filter(q => next.text.startsWith(q.question + '\n\n'));
      // A composer preview can also offer an option verbatim. Only a unique option
      // identifies a question, and the owner bubble already contains just the answer.
      const matches = quoted.length ? quoted : choices.filter(q => q.options.includes(next.text));
      if (matches.length) {
        const q = matches[0]!;
        if (quoted.length) replies.set(next.id, next.text.slice(q.question.length + 2));
        // Identical prompts are ambiguous on the wire. Only the local ID receipt
        // can settle one of those controls.
        if (matches.length === 1) {
          const set = answered.get(q.item) ?? new Set();
          set.add(q.part); answered.set(q.item, set);
          choices = choices.filter(choice => choice !== q);
        }
      } else if (suggestions.includes(next.text)) suggestions = suggestions.filter(s => s !== next.text);
      else {
        sources.clear();
        choices = [];
        suggestions = [];
      }
    }
    start = end + 1;
  }
  return { sources, answered, replies, suggestions: [...new Set(suggestions)] };
}
