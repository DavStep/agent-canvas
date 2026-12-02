// A comment thread under its anchor, and the box a comment is typed in. A comment is the owner's
// own message to the session: sending it needs no consent prompt, and how it went (sent, taken
// into the running turn, queued, not sent) shows on the message.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isReviewDraft, MAX_COMMENT, type CommentMessage, type CommentThread, type Delivery } from '../../../shared/artifacts.ts';
import { ago } from '../ago.ts';
import { Markdown } from '../chat/Markdown.tsx';
import { useArtifactsApi } from './context.ts';
import { ArtifactIcon } from './icons.tsx';

/** How a comment's message went, in a few words; null while nothing is known. */
export function deliveryWord(d: Delivery | undefined): string | null {
  switch (d?.state) {
    case 'draft': return 'In your review';
    case 'unconfirmed': return 'Delivery unconfirmed · check the chat';
    case 'sent': return 'Sent';
    case 'steered': return 'Sent into the running turn';
    case 'queued': return 'Queued: goes out when its turn ends';
    case 'failed': return `Not sent${d.error ? `: ${d.error}` : ''}`;
    case 'cancelled': return 'Taken back before it was sent';
    default: return null;
  }
}

export function CommentBox({ label, placeholder = 'Comment…', submit = 'Comment', autoFocus = true, initialText = '', hint = 'Goes to the session as your message', onAddToReview, onSubmit, onCancel }: {
  /** For assistive tech: what the comment is on. */
  label: string;
  placeholder?: string;
  submit?: string;
  autoFocus?: boolean;
  initialText?: string;
  hint?: string;
  onAddToReview?(text: string): Promise<void>;
  onSubmit(text: string): Promise<void>;
  onCancel?(): void;
}) {
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (autoFocus) box.current?.focus({ preventScroll: true }); }, [autoFocus]);
  const send = async (action = onSubmit) => {
    const said = text.trim();
    if (said === '' || busy) return;
    setBusy(true);
    setError(null);
    try { await action(said); setText(''); } catch (err) { setError((err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')); } finally { setBusy(false); }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
    // Esc leaves the comment, not the viewer or the chat.
    if (e.key === 'Escape' && onCancel) { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };
  return (
    <div className="af-box">
      <textarea ref={box} aria-label={label} placeholder={placeholder} value={text} maxLength={MAX_COMMENT} rows={2}
        onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} disabled={busy} />
      <div className="af-box-row">
        {error !== null ? <span className="af-box-error" role="alert">{error}</span> : <span className="af-box-hint">{hint}</span>}
        {onCancel && <button type="button" className="t-btn ghost" onClick={onCancel}>Cancel</button>}
        {onAddToReview && <button type="button" className="t-btn ghost" disabled={busy || !text.trim()} onClick={() => void send(onAddToReview)}>Add to review</button>}
        <button type="button" className="t-btn outline" disabled={busy || text.trim() === ''} onClick={() => void send()}>{submit}</button>
      </div>
    </div>
  );
}

function Message({ message, sessionName, now }: { message: CommentMessage; sessionName: string; now: number }) {
  const went = message.by === 'owner' ? deliveryWord(message.delivery) : null;
  return (
    <li className={`af-msg is-${message.by}`}>
      <div className="af-msg-top">
        <b>{message.by === 'owner' ? 'You' : sessionName}</b>
        <span>{ago(message.at, now)}</span>
        {went && <span className={`af-went is-${message.delivery!.state}`} data-testid="comment-delivery">{went}</span>}
      </div>
      {message.by === 'owner' ? <p className="af-msg-text">{message.text}</p> : <div className="af-msg-reply"><Markdown text={message.text} /></div>}
    </li>
  );
}

/** One thread: what it is on, its messages, whether it is settled, and a reply. */
export function ThreadView({ thread, label, quote, outdated = false, onPoint }: {
  thread: CommentThread;
  /** Where it is anchored, in a few words ("Line 12", "Region 2"). */
  label: string;
  /** The anchored text, shown when it is not directly above the thread. */
  quote?: ReactNode;
  /** Its anchor is no longer in what the session shows. */
  outdated?: boolean;
  /** The pointer or focus is on the thread: light its anchor. */
  onPoint?(on: boolean): void;
}) {
  const api = useArtifactsApi();
  const [replying, setReplying] = useState(false);
  const [open, setOpen] = useState(!thread.resolved);
  const [failed, setFailed] = useState<string | null>(null);
  const now = Date.now();
  // Settling a thread folds it; reopening shows it again.
  useEffect(() => { setOpen(!thread.resolved); }, [thread.resolved]);
  const run = (p: Promise<void>) => { setFailed(null); p.catch((err: unknown) => setFailed((err as Error).message)); };
  const first = thread.messages[0];
  if (isReviewDraft(thread) && first) {
    return <section className="af-thread" data-review-draft aria-label={`Draft on ${label}`}>
      <header className="af-thread-top">
        <b>Draft</b><span className="af-thread-on">{label}{outdated ? ' · changed since' : ''}</span>
        <span className="af-thread-actions">
          {!replying && <button type="button" className="af-link" onClick={() => setReplying(true)}>Edit</button>}
          <button type="button" className="af-link" onClick={() => run(api.editReviewDraft(thread.id, null))}>Remove</button>
        </span>
      </header>
      {quote}
      {replying ? <CommentBox label={`Edit draft on ${label}`} initialText={first.text} submit="Save draft" hint="Only visible to you"
        onCancel={() => setReplying(false)} onSubmit={async text => { await api.editReviewDraft(thread.id, text); setReplying(false); }} />
        : <p className="af-msg-text">{first.text}</p>}
      {failed && <p className="af-box-error" role="alert">{failed}</p>}
    </section>;
  }
  return (
    <section className={`af-thread${thread.resolved ? ' is-resolved' : ''}`} data-thread={thread.id} data-testid="comment-thread" aria-label={`Comment on ${label}`}
      onPointerEnter={() => onPoint?.(true)} onPointerLeave={() => onPoint?.(false)} onFocus={() => onPoint?.(true)} onBlur={() => onPoint?.(false)}>
      <header className="af-thread-top">
        <span className={`af-state${thread.resolved ? ' is-resolved' : ''}`} data-testid="comment-state">
          {thread.resolved ? <ArtifactIcon name="check" size={12} /> : <i aria-hidden="true" />}{thread.resolved ? 'Resolved' : 'Open'}
        </span>
        <span className="af-thread-on">{label}{outdated ? ' · changed since' : ''}</span>
        {thread.resolved && <button type="button" className="af-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Show'}</button>}
        <span className="af-thread-actions">
          {thread.resolved && <button type="button" className="af-link" onClick={() => run(api.remove(thread.id))}>Delete</button>}
          <button type="button" className="af-link" onClick={() => run(api.resolve(thread.id, !thread.resolved))}>{thread.resolved ? 'Reopen' : 'Resolve'}</button>
        </span>
      </header>
      {!open && first && <p className="af-thread-fold">{first.text}</p>}
      {open && <>
        {quote && <div className="af-quote">{quote}</div>}
        <ol className="af-msgs">{thread.messages.map((m) => <Message key={m.id} message={m} sessionName={api.sessionName} now={now} />)}</ol>
        {replying
          ? <CommentBox label={`Reply to the comment on ${label}`} placeholder="Reply…" submit="Reply" onCancel={() => setReplying(false)}
              onSubmit={async (text) => { await api.reply(thread.id, text); setReplying(false); }} />
          : <button type="button" className="af-reply" onClick={() => setReplying(true)}>Reply…</button>}
      </>}
      {failed !== null && <p className="af-box-error" role="alert">{failed}</p>}
    </section>
  );
}
