// A question from the session (Claude's AskUserQuestion, Codex's requestUserInput) as the thread
// records it. It is answered in the composer (QuestionComposer.tsx), so while it waits the thread
// shows one quiet line; once answered, each question with its answer. A secret answer never shows.
import { memo } from 'react';
import { AskedQuestion } from '../widgets/blocks/AnswerReplies.tsx';
import { SKIPPED, type QuestionItem } from './questionFlow.ts';
import type { Question } from '../../../shared/chat.ts';

export { SKIPPED, type QuestionItem } from './questionFlow.ts';

const RECOMMENDED = /\s*[([]\s*recommended\s*[)\]]/i;

/** An option's label as shown, and whether the session marked it "(Recommended)" (both Claude
    and Codex mark their pick that way, in the label). The answer sent back keeps the full label. */
export function optionLabel(label: string): { name: string; recommended: boolean } {
  const recommended = RECOMMENDED.test(label);
  return { name: recommended ? label.replace(RECOMMENDED, '').trim() || label : label, recommended };
}

/** The option a question recommends, when it marks one. */
export function recommendedOf(q: Question): string | null {
  return q.isSecret ? null : q.options.find((o) => optionLabel(o.label).recommended)?.label ?? null;
}

/** How an answer appears in the thread: a secret one never does. */
export function shownAnswer(q: Question, answer: string | undefined): string {
  if (q.isSecret) return 'Hidden';
  if (answer === SKIPPED) return 'Skipped';
  return answer === undefined || answer === '' ? 'No answer' : answer.replace(new RegExp(RECOMMENDED, 'gi'), '');
}

/** The session's own request as the thread records it: the same question blocks as an answer's
    Question paragraphs, so every question reads alike whoever asked it. */
export const QuestionCard = memo(function QuestionCard({ item }: { item: QuestionItem }) {
  const count = item.questions.length;
  return <div className={`t-question is-${item.status}`} role="group" aria-label={count === 1 ? 'Question' : 'Questions'}>
    {item.questions.map((q, i) => {
      const has = Object.hasOwn(item.answers ?? {}, q.id);
      const waiting = item.status === 'pending' && !has;
      const raw = item.answers?.[q.id];
      const answer = waiting ? undefined : item.status === 'expired' && !has ? 'Expired'
        : shownAnswer(q, raw ?? (item.replyAsMessage ? 'Answered' : undefined));
      const label = (count > 1 ? `Question ${i + 1} of ${count}` : 'Question') + (q.header && q.header !== q.text ? ` · ${q.header}` : '');
      return <AskedQuestion key={q.id} label={label} text={q.text} options={q.options.map(o => optionLabel(o.label).name)} waiting={waiting}
        answer={answer} none={!waiting && (raw === undefined || raw === '' || raw === SKIPPED || item.status === 'expired')} />;
    })}
  </div>;
});
