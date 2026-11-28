// Messages an agent queued for this chat while it was busy ("Queued from orchestrator · …"), above
// the composer: each goes out by itself as its own turn once the chat is free, in this order, and
// the owner can take one back before then. The run queue keeps them (shared/runs.ts, message runs).
import { useState } from 'react';
import type { RunView } from '../../../shared/runs.ts';
import { runOp } from '../bridge.ts';
import { queuedLine } from '../links/links.ts';

export function QueuedMessages({ runs }: { runs: RunView[] }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const shown = runs.filter((r) => !gone.has(r.id));
  if (shown.length === 0) return null;
  const cancel = (id: string) => {
    setGone((g) => new Set([...g, id]));
    runOp({ type: 'cancelRun', id }).catch(() => setGone((g) => { const next = new Set(g); next.delete(id); return next; }));
  };
  return (
    <section className="cs-queued" aria-label="Queued messages">
      <ol role="list">
        {shown.map((r) => (
          <li key={r.id} className={`cs-queued-row${r.status === 'starting' ? ' is-sending' : ''}`}>
            <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h7M2.5 8h11M2.5 12h11M12 2.5 13.5 4 12 5.5" /></svg>
            <span className="cs-queued-text" title={`${r.reason}\n\n${r.prompt}`}>{queuedLine(r)}</span>
            <span className="cs-queued-when">{r.status === 'starting' ? 'Sending…' : r.status === 'blocked' ? 'Not sent' : r.reason.startsWith('Queued: ') ? r.reason.slice(8) : 'After this turn'}</span>
            {r.status !== 'starting' && (
              <button type="button" className="icon-btn cs-queued-x" aria-label={`Cancel the queued message: ${queuedLine(r)}`} title="Cancel" onClick={() => cancel(r.id)}>
                <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
