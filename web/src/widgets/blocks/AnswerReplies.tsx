// These controls reply to the chat that owns the answer. A pick is an ordinary owner message.
import { useRef, useState } from 'react';
import type { AnswerPart } from '../../../../shared/outcome.ts';
import { Markdown } from '../../chat/Markdown.tsx';
import { Shell } from '../kit/Shell.tsx';

export function ReplyChoice({ label, disabled, primary, onPick }: { label: string; disabled: boolean; primary?: boolean; onPick(): void }) {
  return <button type="button" className={`wk-btn wk-answer-option${primary ? ' is-primary' : ''}`} disabled={disabled} onClick={onPick}>{label}</button>;
}

export function AnswerReplies({ parts, onReply }: { parts: AnswerPart[]; onReply(text: string): Promise<void> }) {
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [locked, setLocked] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  async function send(text: string) {
    if (!text.trim() || sending.current) return;
    sending.current = true;
    setLocked(true);
    setError('');
    try { await onReply(text); }
    catch (e) {
      sending.current = false;
      setLocked(false);
      setError(e instanceof Error ? e.message : 'Could not send the reply.');
    }
  }
  return <>{parts.map((part, i) => {
    if (part.kind === 'markdown') return <Markdown key={i} text={part.text} />;
    const draft = drafts[i] ?? '';
    const answer = (value: string) => send(part.text + '\n\n' + value.trim());
    return <Shell key={i} place="chat" title={part.kind === 'question' ? 'Question' : 'Suggestion'}>
      <Markdown text={part.text} />
      {part.kind === 'question' ? <>
        {part.options.length > 0 && <div className="wk-buttons">{part.options.map((option, n) =>
          <ReplyChoice key={n} label={option} disabled={locked} onPick={() => void answer(option)} />)}</div>}
        <form className="wk-answer-form" onSubmit={e => { e.preventDefault(); if (draft.trim()) void answer(draft); }}>
          <input aria-label={'Reply to ' + part.text} placeholder="Your reply" disabled={locked} value={draft}
            onChange={e => setDrafts({ ...drafts, [i]: e.target.value })} />
          <button type="submit" className="wk-btn" disabled={locked || !draft.trim()}>Send reply</button>
        </form>
      </> : <div className="wk-buttons"><button type="button" className="wk-btn" disabled={locked}
        onClick={() => void send(part.text)}>Send suggestion</button></div>}
    </Shell>;
  })}{error && <p role="alert">{error}</p>}</>;
}
