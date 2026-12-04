import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { runOp } from '../bridge.ts';
import { QueueIcon } from './CardMenu.tsx';
import type { CardWait } from './links.ts';

type Failure = NonNullable<CardWait['failure']>;

export function FailedStartNotice({ failure, id, prompt, destination, onOpenChat }: { failure: Failure; id: string; prompt: string; destination: string; onOpenChat(trigger: HTMLElement, keyboard: boolean): void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useId();
  const operation = failure.reset ? 'Automatic continuation after a usage limit'
    : failure.target.kind === 'new' ? 'Start a new session'
    : failure.target.kind === 'handoff' ? 'Hand off to the project orchestrator' : 'Send queued prompt';
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    const button = trigger.current;
    const card = button?.closest<HTMLElement>('[data-card-id]');
    el.showModal();
    return () => {
      el.close();
      (button?.isConnected ? button : card)?.focus({ preventScroll: true });
    };
  }, [open]);

  async function act(type: 'dismissFailedStart' | 'retryRun') {
    if (busy) return;
    setBusy(true);
    try {
      await runOp({ type, id, attempt: failure.attempt });
      setOpen(false);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }

  return <>
    <button ref={trigger} type="button" className="chip link-wait is-blocked failed-start" data-run-notice=""
      aria-haspopup="dialog" title={failure.error} onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setError(''); setOpen(true); }}>
      <QueueIcon /><span>Did not start: {failure.error}</span>
    </button>
    {open && createPortal(<dialog ref={dialog} className="ns lk" aria-labelledby={title}
      onCancel={() => setOpen(false)} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
      onPointerDown={e => { e.stopPropagation(); if (e.target === e.currentTarget) setOpen(false); }}>
      <section className="ns-panel lk-panel failed-start-panel">
        <header className="ns-head"><h2 id={title}>Did not start</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>×</button>
        </header>
        <p className="failed-start-reason">{failure.error}</p>
        <p><strong>{operation}</strong><br />{destination}</p>
        {prompt && <blockquote>{prompt}</blockquote>}
        <p className="lk-note">{id} · Queued {new Date(failure.queuedAt).toLocaleString()}</p>
        {failure.reset && <p>{failure.continued ? 'This chat has received a later prompt. The old continuation can be left unsent.'
          : 'Open the chat to review its current interruption before continuing.'}</p>}
        {error && <p className="lk-error" role="alert">{error}</p>}
        <footer className="ns-foot">
          <button type="button" className="t-btn" onClick={() => setOpen(false)}>Close</button>
          {failure.reset && !failure.continued && <button type="button" className="t-btn" onClick={e => {
            const button = trigger.current;
            setOpen(false);
            if (button) onOpenChat(button, e.detail === 0);
          }}>Open chat</button>}
          {failure.canRetry && <button type="button" className="t-btn" disabled={busy} onClick={() => void act('retryRun')}>Try again</button>}
          {failure.canDismiss && <button type="button" className="t-btn" disabled={busy} onClick={() => void act('dismissFailedStart')}>Dismiss notice</button>}
        </footer>
      </section>
    </dialog>, document.body)}
  </>;
}
