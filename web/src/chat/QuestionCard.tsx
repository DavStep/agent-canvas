// A question from the session (Claude's AskUserQuestion, Codex's requestUserInput) as the thread
// records it. It is answered in the composer (QuestionComposer.tsx), so while it waits the thread
// shows one quiet line; once answered, each question with its answer. A secret answer never shows.
import { memo } from 'react';
import { Markdown } from './Markdown.tsx';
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

const wasAnswered = (answer: string | undefined): boolean => answer !== undefined && answer !== '' && answer !== SKIPPED;

export const QuestionCard = memo(function QuestionCard({ item }: { item: QuestionItem }) {
  const count = item.questions.length;
  if (item.status === 'pending') {
    const left = item.questions.filter(q => !Object.hasOwn(item.answers ?? {}, q.id)).length;
    return <div className="t-question is-pending" role="status">
      <span className="t-q-dot" aria-hidden="true" />
      <span className="t-q-title">{count === 1 ? item.questions[0]!.header || 'Question' : `${count} questions`}</span>
      <span className="t-q-where">{left < count ? `${count - left} of ${count} answered · ` : ''}Answer below</span>
    </div>;
  }
  return <div className={`t-question is-${item.status}`} role="group" aria-label={count === 1 ? 'Question' : 'Questions'}>
    {count > 1 && item.status === 'answered' &&
      <div className="t-q-tally">{item.questions.filter(q => wasAnswered(item.answers?.[q.id])).length}/{count} answered</div>}
    {item.questions.map(q => <div className="t-q-done" key={q.id}>
      <div className="t-q-asked"><Markdown text={q.text} /></div>
      <div className={`t-q-answer${wasAnswered(item.answers?.[q.id]) ? '' : ' is-none'}`}>
        <Markdown text={item.status === 'expired' ? 'Expired' : shownAnswer(q, item.answers?.[q.id] ?? (item.replyAsMessage ? 'Answered' : undefined))} />
      </div>
    </div>)}
  </div>;
});
