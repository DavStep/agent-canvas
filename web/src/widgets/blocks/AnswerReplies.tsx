// These controls reply to the chat that owns the answer. A pick is an ordinary owner message.
import { useQuestionDraft } from '../../chat/questionDraft.ts';
import type { AnswerPart } from '../../../../shared/outcome.ts';
import { Markdown } from '../../chat/Markdown.tsx';
import { Shell } from '../kit/Shell.tsx';

export function ReplyChoice({ label, disabled, primary, onPick }: { label: string; disabled: boolean; primary?: boolean; onPick(): void }) {
  return <button type="button" className={`wk-btn wk-answer-option${primary ? ' is-primary' : ''}`} disabled={disabled} onClick={onPick}>{label}</button>;
}

export function AnswerReplies({ parts, source, answered, onReply }: {
  parts: AnswerPart[]; source?: string; answered?: Set<number>; onReply(text: string): Promise<void>;
}) {
  const editor = useQuestionDraft(source);
  const occurrences = new Map<string, number>();
  return <>{parts.map((part, i) => {
    if (part.kind === 'markdown') return <Markdown key={i} text={part.text} />;
    if (part.kind === 'suggestion') return <Shell key={i} place="chat" title="Suggestion"><Markdown text={part.text} /></Shell>;
    const ordinal = occurrences.get(part.text) ?? 0;
    occurrences.set(part.text, ordinal + 1);
    const id = JSON.stringify([part.text, ordinal]);
    const field = editor.field(id);
    const draft = field.text ?? '';
    const busy = editor.busy.has(id);
    const done = field.sent || (answered?.has(i) && !editor.errors.has(id));
    const send = (value: string) => {
      if (done || !value.trim()) return;
      editor.edit(id, { text: value });
      void editor.deliver(id, async () => {
        await onReply(part.text + '\n\n' + value.trim());
        editor.edit(id, { sent: true });
      });
    };
    return <Shell key={id} place="chat" title="Question">
      <Markdown text={part.text} />
      {done ? part.options.length > 0 && <ul>{part.options.map((option, n) => <li key={n}><Markdown text={option} /></li>)}</ul> : <>
        {part.options.length > 0 && <div className="wk-buttons">{part.options.map((option, n) =>
          <button key={n} type="button" className="wk-btn wk-answer-option" disabled={busy} onClick={() => send(option)}><Markdown text={option} /></button>)}</div>}
        <form className="wk-answer-form" onSubmit={e => { e.preventDefault(); send(draft); }}>
          <input aria-label={'Reply to ' + part.text} placeholder="Your reply" disabled={busy} value={draft}
            onChange={e => editor.edit(id, { text: e.target.value })} />
          <button type="submit" className="wk-btn" disabled={busy || !draft.trim()}>Send reply</button>
        </form>
        {editor.errors.has(id) && <p role="alert">{editor.errors.get(id)}</p>}
      </>}
    </Shell>;
  })}</>;
}
