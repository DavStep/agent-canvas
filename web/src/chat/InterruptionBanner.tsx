// The end of an interrupted session's thread: what cut its turn off (a usage limit, an error, its
// process ending), with Continue and Abort. Enter on the banner itself continues and Esc aborts,
// as on a permission card; while a usage limit has not reset, Continue waits with a countdown.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SessionInterruption } from '../../../shared/types.ts';
import { countdown, interruptionHeadline, limitPending, limitReady, resetClock } from '../../../shared/interruption.ts';
import { useLiveNow } from './useLiveNow.ts';

/** What a key does on the banner. `onBanner`: the banner itself has focus; `within`: it or a control in it. */
export function bannerKey(e: { key: string; onBanner: boolean; within: boolean; modifiers: boolean }): 'continue' | 'abort' | null {
  if (e.modifiers) return null;
  if (e.key === 'Enter' && e.onBanner) return 'continue';
  if (e.key === 'Escape' && e.within) return 'abort';
  return null;
}

export interface InterruptionBannerProps {
  /** Absent for a provider-recorded Stop whose initiator is unknown. */
  interruption?: SessionInterruption;
  now: number;
  /** Why Continue cannot send now (the session is read-only here, the provider is signed out…), or null. */
  blocked: string | null;
  onContinue(): Promise<void>;
  onAbort?(): Promise<void> | void;
  /** Another way on, before Continue (an orchestrator's Switch subscription after a usage limit). */
  alternative?: ReactNode;
}

export function InterruptionBanner({ interruption: i, now: appNow, blocked, onContinue, onAbort, alternative }: InterruptionBannerProps) {
  // Counts down by the second while a limit holds, and turns to "Limit reset" on time.
  const now = useLiveNow(appNow, i && limitPending(i, appNow) ? i.resetsAt : null);
  const ready = i && limitReady(i, now);
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = !!i && limitPending(i, now);
  const canContinue = !busy && !waiting && blocked === null;

  // It takes focus as a permission card does, unless the owner is busy elsewhere.
  useEffect(() => {
    const active = document.activeElement;
    if (i && (active === null || active === document.body)) box.current?.focus({ preventScroll: true });
  }, [i?.at]);

  const run = (act: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    Promise.resolve().then(act).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : String(err));
    }).finally(() => setBusy(false));
  };
  const continueTurn = () => { if (canContinue) run(onContinue); };
  const abort = () => { if (onAbort) run(onAbort); };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const act = bannerKey({ key: e.key, onBanner: e.target === e.currentTarget, within: true, modifiers: e.metaKey || e.ctrlKey || e.altKey || e.shiftKey });
    if (act === null || (act === 'abort' && !onAbort)) return;
    e.preventDefault();
    e.stopPropagation();
    if (act === 'continue') continueTurn();
    else abort();
  };

  const continueTip = waiting ? `The limit resets at ${resetClock(i.resetsAt!, now)}` : blocked ?? (i ? 'Resume the session and finish the interrupted turn' : 'Resume this chat');
  return (
    <div ref={box} className={`cs-banner ${i ? 'is-interrupted' : 'is-dismissed'}${ready ? ' is-reset' : ''}`} role="group" aria-label={i ? 'Interrupted turn' : 'Stopped turn'} tabIndex={i ? 0 : undefined} onKeyDown={i ? onKeyDown : undefined}
      data-kind={i?.kind ?? 'stopped'}>
      {i && (ready ? <i className="ready-dot" aria-hidden="true" /> : <i className="alert-dot" aria-hidden="true">!</i>)}
      <span className="cs-interrupt-text">
        <b>{i ? interruptionHeadline(i, now) : 'Stopped'}</b>
        {i && <span className="note" title={i.reason}>{i.reason}</span>}
        {error !== null && <span className="cs-interrupt-error" role="alert">{error}</span>}
      </span>
      <span className="cs-interrupt-actions">
        {onAbort && <button type="button" className="t-btn ghost" disabled={busy} onClick={abort} title="Dismiss: the session becomes a normal idle one">Abort</button>}
        {alternative}
        <button type="button" className={i ? "t-btn continue" : "t-btn outline"} disabled={!canContinue} onClick={continueTurn} title={continueTip}>
          {waiting ? `Continue in ${countdown(i.resetsAt!, now)}` : 'Continue'}
        </button>
        {i && <span className="t-ask-keys" aria-hidden="true"><kbd>↵</kbd><span>continue</span>{onAbort && <><kbd>esc</kbd><span>abort</span></>}</span>}
      </span>
    </div>
  );
}
