// The questions waiting on the owner, asked one at a time in the composer (QuestionComposer.tsx).
// Two sources feed it: a provider's own request (Claude's AskUserQuestion, Codex's
// requestUserInput), and Question paragraphs in a final answer. Nothing is sent until the last
// question is answered or skipped; then every answer goes back together.
import type { ChatItem, Question } from '../../../shared/chat.ts';
import { joinReply, threadReplies } from './replyParts.ts';

export type QuestionItem = Extract<ChatItem, { kind: 'question' }>;

/** What a skipped question answers with (the Claude app's wording), so the session knows it was
    passed over rather than left blank. */
export const SKIPPED = '[No preference]';

export interface FlowQuestion extends Question {
  /** The answer the session suggests: a prose Suggestion right after the question. */
  suggestion?: string;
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
  if (!prose) return null;
  const open = threadReplies(items, resting).open;
  if (!open.length) return null;
  return {
    key: 'prose:' + JSON.stringify(open.map(c => [c.item, c.part])),
    questions: open.map(c => ({
      id: JSON.stringify([c.item, c.part]), header: '', text: c.question, multiSelect: false, allowOther: true,
      options: c.options.map(label => ({ label, description: '' })), ...(c.suggestion ? { suggestion: c.suggestion } : {}),
    })),
  };
}

/** The message that answers prose questions, in the order they were asked. */
export function proseReply(flow: QuestionFlow, answers: Record<string, string>): string {
  return joinReply(flow.questions.map(q => ({ question: q.text, answer: answers[q.id] ?? SKIPPED })));
}
