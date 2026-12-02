import { useEffect, useRef, useState } from 'react';
import { SAFETY_LABEL } from '../../../shared/safety.ts';
import type { TakeoverLink, TakeoverPreview } from '../../../shared/takeover.ts';
import type { SessionView } from '../../../shared/types.ts';
import type { SessionLinks } from './sessionLinks.tsx';

function launchStatus(op: TakeoverLink): string {
  if (op.status === 'waiting') return 'Codex is queued. Waiting work stays with Claude until acceptance.';
  if (op.status !== 'failed') return 'Waiting for Codex to accept the task…';
  if (op.sent) return 'Codex submission is unconfirmed. Waiting work is held.';
  if (op.allocating) return 'Codex did not confirm thread creation. The task was never sent.';
  if (op.candidate) return 'Codex created a thread. The task was never sent.';
  return 'Codex did not start.';
}

export function WorkerRecovery({ session, links, unavailable }: {
  session: SessionView; links: SessionLinks; unavailable?: string;
}) {
  const [preview, setPreview] = useState<TakeoverPreview | null>(null);
  const message = useRef<HTMLPreElement>(null);
  useEffect(() => { if (preview) message.current?.focus(); }, [preview]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const op = session.takeover;
  const id = session.id;
  const at = op?.at ?? session.interruption?.at;
  const call = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const button = (label: string, act: () => Promise<void>, disabled = false) =>
    <button type="button" className="t-btn outline" disabled={busy || disabled} onClick={() => void call(act)}>{label}</button>;
  if (at === undefined) return null;
  const peer = op?.target && (id === op.source ? op.target : op.source);
  return <section className="cs-banner cs-recovery" aria-label="Worker handoff">
    {peer ? <>
      <span>{id === op!.source ? 'Codex accepted this task.' : 'Continued from Claude.'}</span>
      <button className="t-btn outline" onClick={e => links.open(peer, e.currentTarget, e.detail === 0)}>
        {id === op!.source ? 'Open Codex chat' : 'Open Claude chat'}
      </button>
    </> : op ? <>
      <span role="status">{launchStatus(op)}</span>
      {op.status === 'failed' && <>
        {op.error && <span className="note">{op.error}</span>}
        {(op.sent || (!op.candidate && !op.allocating)) && button(op.sent ? 'Check launch' : 'Retry with Codex', () => window.canvas!.retryTakeover(id, at))}
      </>}
      {!op.sent && (op.status === 'failed' || op.status === 'waiting') &&
        button('Keep Claude', () => window.canvas!.runOp({ type: 'cancelRun', id: op.run }))}
    </> : preview ? <>
      <strong>Review the handoff to Codex</strong>
      <span className="cs-recovery-checkout">{preview.cwd} · {SAFETY_LABEL[preview.safety]} · {preview.mode === 'read-only' ? 'Read only' : preview.mode === 'full-access' ? 'Full access' : 'Workspace edits'}</span>
      <pre ref={message} tabIndex={0} aria-label="Exact message to Codex">{preview.prompt}</pre>
      <span>Move all work still waiting on Claude when Codex accepts.</span>
      {!preview.waits.length && <span className="note">Nothing currently waits on this chat.</span>}
      {!!preview.waits.length && <ul>{preview.waits.map(w => <li key={w.id}>{w.title}</li>)}</ul>}
      <div className="cs-interrupt-actions">
        <button type="button" className="t-btn ghost" disabled={busy} onClick={() => { setPreview(null); setError(''); }}>Cancel</button>
        {button('Confirm handoff', async () => {
          try { await window.canvas!.confirmTakeover(id, at, preview.digest); }
          finally { setPreview(null); }
        }, !!unavailable)}
      </div>
    </> : button('Continue with Codex', async () => setPreview(await window.canvas!.previewTakeover(id, at)), !!unavailable)}
    {!op && unavailable && <span className="note">{unavailable}</span>}
    {error && <span role="alert" className="cs-interrupt-error">{error}</span>}
  </section>;
}
