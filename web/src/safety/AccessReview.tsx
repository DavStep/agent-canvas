import { useEffect, useState } from 'react';
import { awaitingAccess, type AccessDecision, type AccessRequest } from '../../../shared/accessRequest.ts';
import { permissionLabels, projectApprovalHint } from '../../../shared/safety.ts';
import { chatBridge } from '../bridge.ts';
import { SafetyIcon } from './SafetyIcon.tsx';
import './accessReview.css';

export function AccessReview({ origin, onPending }: { origin: string; onPending?(origin: string | null): void }) {
  const [view, setView] = useState<AccessRequest>();
  const [dismissed, setDismissed] = useState<string>();
  useEffect(() => chatBridge.onAccessRequest(origin, request => {
    setView(request);
    if (request.origin === origin) onPending?.(awaitingAccess(request) ? origin : null);
  }), [origin, onPending]);
  if (!view || view.origin !== origin || dismissed === view.id) return null;
  return <Review key={view.id} view={view} dismiss={() => setDismissed(view.id)} />;
}

function Review({ view, dismiss }: { view: AccessRequest; dismiss(): void }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const { origin, id, rows, status } = view;
  const pending = status === 'pending';
  const applying = status === 'applying';
  const ready = rows.filter(r => r.status === 'ready').length;
  const applied = rows.filter(r => r.status === 'applied').length;
  const heading = pending ? 'Allow full access?' : applying ? 'Applying full access…'
    : status === 'cancelled' ? 'Cancelled · No changes' : status === 'expired' ? 'Review expired · No changes'
    : applied ? `Full access approved for ${applied} of ${rows.length} chat${rows.length === 1 ? '' : 's'}` : 'No changes confirmed';
  const action = (decision: AccessDecision, label: string) => (
    <button type="button" className={`t-btn ${decision === 'approve' ? 'allow' : 'outline'}`} disabled={sending}
      data-access-origin={origin} data-access-request={id} data-access-decision={decision}
      onClick={() => {
        setSending(true);
        setError('');
        void chatBridge.decideAccess(origin, id, decision).catch(err => {
          setSending(false);
          setError(err instanceof Error ? err.message : 'Could not confirm this review.');
        });
      }}>{label}</button>
  );
  return (
    <section className={`access-review t-ask${pending ? '' : ' settled'}`} aria-label="Chat permissions">
      <div className="t-ask-body">
        <h3 role="status"><SafetyIcon level="turbo" size={16} />{heading}</h3>
        <div className="access-path">{view.folder}</div>
        {pending && <p className="t-ask-detail">Full access lets chats run commands, edit files on your Mac and use the network without asking. {projectApprovalHint}
          {rows.some(r => r.status === 'ready' && r.busy) && ' Work continues. Approval covers new routine actions immediately, even if the provider switches next turn. Pending prompts still need your answer.'}</p>}
        <ul>
          {rows.map(row => {
            const proposed = row.status === 'applied' || (row.status === 'ready' && (pending || applying));
            return <li key={row.id}>
              <div className="access-name"><bdi>{row.title}</bdi></div>
              <span className="access-level">{row.current}{proposed && <> → <b>{permissionLabels.turbo}</b></>}</span>
              <div className="access-identity">{row.provider === 'claude' ? 'Claude' : row.provider === 'codex' ? 'Codex' : <bdi>{row.profile ?? 'ACP'} · ACP</bdi>}
                {pending && row.busy && ' · Active'}</div>
              <code>{row.id}{row.cwd !== view.folder && <> · {row.cwd}</>}</code>
              {row.detail && <div className="access-detail" data-result={row.status}>
                {row.status === 'failed' ? 'Failed · ' : row.status === 'stale' ? 'Skipped · ' : row.status === 'unsupported' ? 'Unavailable · ' : ''}{row.detail}
              </div>}
            </li>;
          })}
        </ul>
        {error && <p role="alert">{error}</p>}
        {!applying && <div className="t-ask-actions">
          {pending ? <>{action('cancel', 'Cancel')}{action('approve', `Allow full access for ${ready} chat${ready === 1 ? '' : 's'}`)}</>
            : <button type="button" className="t-btn outline" onClick={dismiss}>Dismiss</button>}
        </div>}
      </div>
    </section>
  );
}
