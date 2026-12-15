import { useEffect, useRef, useState } from 'react';
import { MAX_PROMPT, type MessageAction, type RunView } from '../../../shared/runs.ts';
import { chatBridge } from '../bridge.ts';
import { queuedLine } from '../links/links.ts';
import { errorText } from '../preview/BrowserTab.tsx';

interface Props { session: string; canSteer: boolean; blocked: boolean }

function MessageRow({ run, session, canSteer, blocked }: Props & { run: RunView }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string>();
  const lock = useRef(false);
  const { id, messageVersion: version = 0, editing } = run;
  const call = (action: MessageAction['action'], text?: string) =>
    chatBridge.messageAction({ id, session, version, action, text });

  // A preview is truncated. Read the full draft only once a durable edit hold is visible.
  useEffect(() => {
    if (!editing) { setText(undefined); return; }
    let live = true;
    call('read').then(value => { if (live && typeof value === 'string') setText(value); },
      err => { if (live) setError(errorText(err)); });
    return () => { live = false; };
  }, [session, id, version, editing]);

  const act = async (action: MessageAction['action']) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await call(action, action === 'save' ? text : undefined); }
    catch (err) { setError(errorText(err)); }
    finally { lock.current = false; setBusy(false); }
  };
  const files = run.attachmentNames?.join(', ');
  const label = queuedLine(run);
  const sending = run.status === 'starting';
  return <li>
    {editing ? <div className="cs-queue-edit">
      {text !== undefined && <textarea autoFocus aria-label="Edit queued message" rows={2}
        disabled={busy} value={text} maxLength={MAX_PROMPT} onChange={e => {
          const next = e.target.value;
          setText(next);
          void call('draft', next).catch(err => setError(errorText(err)));
        }} onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
            e.stopPropagation();
            e.preventDefault();
            if (!e.repeat) void act(e.key === 'Escape' ? 'cancel' : 'save');
          }
        }} />}
      <div className="cs-queued-row">
        <span className="cs-queued-text" title={files}>Queue paused{files && ' · ' + files}</span>
        <button disabled={busy} onClick={() => act('cancel')}>Cancel</button>
        <button disabled={busy || text === undefined || (!text.trim() && !files)} onClick={() => act('save')}>Save</button>
      </div>
    </div> : <div className="cs-queued-row">
      <span className="cs-queued-text" title={[run.reason, run.prompt, files].filter(Boolean).join('\n')}>
        {run.by === 'owner' ? run.prompt.trim() : label}{files && (run.prompt ? ' · ' : '')}{files}
      </span>
      {sending ? <span>Sending…</span> : run.scheduled ? <span>Scheduled</span> : <>
        {run.failure?.canRetry && <button disabled={busy || blocked} onClick={() => act('retry')}>Retry</button>}
        <button disabled={busy || !canSteer} title={canSteer ? 'Send into this turn' : 'Needs a running turn that accepts steering'}
          onClick={() => act('steer')}>Steer</button>
        <button disabled={busy} onClick={() => act('edit')}>Edit</button>
        <button disabled={busy} onClick={() => act('remove')} title="Remove from queue"
          aria-label={`Remove · Cancel the queued message: ${label}`}>Remove</button>
      </>}
    </div>}
    {(error || run.error) && <div role="alert">{error || run.error}</div>}
  </li>;
}

export function QueuedMessages({ runs, ...props }: Props & { runs: RunView[] }) {
  return <section className="cs-queued" aria-label="Queued messages">
    <div className="cs-queue-label">Queued · {runs.length} <span>{props.canSteer ? 'After this turn' : 'Separate turns'}</span></div>
    <ol>{runs.map(run => <MessageRow key={run.id} run={run} {...props} />)}</ol>
  </section>;
}
