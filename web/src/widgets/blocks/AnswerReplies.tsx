// An answer's Question and Suggestion paragraphs as the thread shows them. They are answered in
// the composer (chat/QuestionComposer.tsx), so here they read as labelled prose: an open question
// shows only its words; an answered one its answer. A Suggestion right after a question is that
// question's suggested answer: the composer offers it, and the thread shows it once the question
// is settled. Any other Suggestion stays in the answer, labelled.
import type { AnswerPart } from '../../../../shared/outcome.ts';
import { Markdown, replyMarkdown } from '../../chat/Markdown.tsx';
import { pairedTo } from '../../chat/replyParts.ts';
import { SKIPPED } from '../../chat/questionFlow.ts';

export function ReplyChoice({ label, disabled, primary, onPick }: { label: string; disabled: boolean; primary?: boolean; onPick(): void }) {
  return <button type="button" className={`wk-btn wk-answer-option${primary ? ' is-primary' : ''}`} disabled={disabled} onClick={onPick}>{label}</button>;
}

/** One asked question as the thread shows it, whoever asked it: the session's own request
    (QuestionCard.tsx) or a Question paragraph. Waiting, it points at the composer; settled, its
    answer sits under it (or, never answered, its options). */
export function AskedQuestion({ label, text, options, waiting, answer, none }: {
  label: string; text: string; options: string[]; waiting: boolean; answer?: string; none?: boolean;
}) {
  return <div className={`t-pq${waiting ? ' is-open' : ''}`} role="note" aria-label="Question">
    <span className="t-pq-label">{label}{waiting && <span className="t-pq-where"> · answer below</span>}</span>
    <Markdown text={text} />
    {!waiting && answer === undefined && options.length > 0 && <ul className="t-pq-options">{options.map((option, k) => <li key={k}><Markdown text={option} /></li>)}</ul>}
    {answer !== undefined && <div className={`t-pq-answer${none ? ' is-none' : ''}`}><Markdown text={answer} /></div>}
  </div>;
}

export function AnswerReplies({ parts, answered, open, files }: { files?: ReadonlyMap<string, string>; parts: AnswerPart[]; answered?: Map<number, string>; open?: Set<number> }) {
  const remaining = files && new Map(files);
  const pairs = pairedTo(parts);
  const asked = parts.filter(p => p.kind === 'question').length;
  let n = 0;
  return <>{parts.map((part, i) => {
    if (part.kind === 'markdown') return replyMarkdown(part.text, remaining, i);
    if (part.kind === 'suggestion') {
      const to = pairs[i]!;
      if (to >= 0) return open?.has(to) || (answered?.has(to) && answered.get(to) === part.text) ? null
        : <div key={i} className="t-pq is-suggested"><span className="t-pq-label">Suggested</span>{replyMarkdown(part.text, remaining)}</div>;
      return <div key={i} className="t-pq is-suggestion" role="note" aria-label="Suggestion"><span className="t-pq-label">Suggestion</span>{replyMarkdown(part.text, remaining)}</div>;
    }
    n++;
    const answer = answered?.get(i);
    return <AskedQuestion key={i} label={asked > 1 ? `Question ${n} of ${asked}` : 'Question'} text={part.text} options={part.options}
      waiting={open?.has(i) ?? false} answer={answer === undefined ? undefined : answer === SKIPPED ? 'Skipped' : answer} none={answer === SKIPPED} />;
  })}</>;
}
