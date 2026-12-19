// The questions waiting on the owner, asked one at a time in the composer (QuestionComposer.tsx).
// Two sources feed it: a provider's own request (Claude's AskUserQuestion, Codex's
// requestUserInput), and Question paragraphs in a final answer. Nothing is sent until the last
// question is answered or skipped; then every answer goes back together.
import type { ChatItem, Question } from '../../../shared/chat.ts';
import { joinReply, proseQuestionId, threadReplies } from './replyParts.ts';

export type QuestionItem = Extract<ChatItem, { kind: 'question' }>;

/** What a skipped question answers with (the Claude app's wording), so the session knows it was
    passed over rather than left blank. */
export const SKIPPED = '[No preference]';

export interface FlowQuestion extends Question {
  /** For a prose question, the assistant item that supplied it. */
  itemId?: string;
  /** The answer the session suggests: a prose Suggestion right after the question. */
  suggestion?: string;
  /** The option that suggestion names, when it names exactly one: marked Suggested, not typed. */
  suggested?: string;
}

const plain = (text: string) => text.toLowerCase().replace(/[*_`~"'“”‘’]/g, '').replace(/\s+/g, ' ').replace(/[\s.!:;,]+$/, '').trim();
const LEAD = /^(?:i(?:d| would)? (?:go with|pick|choose|suggest|recommend)|go with|use|pick|choose|take|option)\s+/;

/** The one option a prose Suggestion names: the option itself, or the option leading it ("Large,
    because…", "Go with Large"). Null when it names none, or no single one. */
export function suggestedOption(options: string[], suggestion: string | undefined): string | null {
  if (!suggestion || !options.length) return null;
  const said = plain(suggestion);
  const bare = said.replace(LEAD, '');
  const exact = options.filter(o => [said, bare].includes(plain(o)));
  if (exact.length) return exact.length === 1 ? exact[0]! : null;
  // Else the longest option the suggestion starts with ("Large and tall" over "Large").
  const leads = (text: string, option: string) => option !== '' && text.startsWith(option) && /^[\s,.:;—–(-]/.test(text.slice(option.length));
  const hits = options.filter(o => leads(said, plain(o)) || leads(bare, plain(o))).sort((a, b) => plain(b).length - plain(a).length);
  return hits.length && (hits.length === 1 || plain(hits[0]!).length > plain(hits[1]!).length) ? hits[0]! : null;
}

/** A prose question that asks for a go-ahead ("Should I merge it?", "Want me to ship it?") and
    lists no choices of its own gets Yes and No to pick; its field still takes any other answer.
    Only the first sentence counts, and one that offers alternatives ("… or …") is left typed. */
const YES_NO = /^(?:should|shall|do|does|did|can|could|would|will|is|are|was|were|has|have|may|want me to|ok(?:ay)? to)\b/i;
export function yesNoOptions(question: string): string[] {
  const end = question.indexOf('?');
  if (end < 0) return [];
  const first = question.slice(0, end).replace(/^[\s*_`>]+/, '');
  return YES_NO.test(first) && !/\bor\b/i.test(first) ? ['Yes', 'No'] : [];
}

export interface QuestionFlow {
  /** Identifies this set of questions: its draft survives a reopen under this key. */
  key: string;
  questions: FlowQuestion[];
  /** The provider's request these answer; absent for prose questions, answered by a message. */
  request?: QuestionItem;
}

/** The pending provider request, oldest first; else the open prose questions of the latest answer. */
export function questionFlow(items: ChatItem[], resting: boolean, prose: boolean): QuestionFlow | null {
  const request = items.find((i): i is QuestionItem => i.kind === 'question' && i.status === 'pending');
  if (request) {
    const questions = request.questions.filter(q => !Object.hasOwn(request.answers ?? {}, q.id));
    if (questions.length) return { key: request.replyAsMessage ? request.id : JSON.stringify([request.id, request.at]), questions, request };
  }
  if (!prose || !resting) return null;
  const open = threadReplies(items, resting).open;
  if (!open.length) return null;
  return {
    key: 'prose:' + JSON.stringify(open.map(c => [c.item, c.part])),
    questions: open.map(c => {
      const options = c.options.length ? c.options : yesNoOptions(c.question);
      const suggested = suggestedOption(options, c.suggestion);
      return {
        id: proseQuestionId(c.item, c.part), itemId: c.item, header: '', text: c.question, multiSelect: false, allowOther: true,
        options: options.map(label => ({ label, description: '' })), ...(c.suggestion ? { suggestion: c.suggestion } : {}),
        ...(suggested ? { suggested } : {}),
      };
    }),
  };
}

/** The message that answers prose questions, in the order they were asked. */
export function proseReply(flow: QuestionFlow, answers: Record<string, string>): string {
  return joinReply(flow.questions.map(q => ({ question: q.text, answer: answers[q.id] ?? SKIPPED })));
}
