// Turbo's one-time explanation: the first time the owner picks Turbo (as a level, or as the
// Bypass / Full access mode that is Turbo) a dialog says plainly what it removes, and Turbo is
// only turned on from its own button. Once confirmed it is not shown again on this Mac; the pick
// itself always stays the owner's own click.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SafetyIcon } from './SafetyIcon.tsx';

const KEY = 'agent-canvas:turbo-explained';

export function turboExplained(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
function rememberExplained(): void {
  try { localStorage.setItem(KEY, '1'); } catch { /* shown again next time */ }
}

function TurboDialog({ onAnswer }: { onAnswer(ok: boolean): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    // The safe answer has the focus: Enter never turns Turbo on by accident.
    cancel.current?.focus();
  }, []);
  return (
    <dialog ref={dialog} className="ns sf-turbo" aria-labelledby="sf-turbo-title" data-testid="turbo-explanation"
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onAnswer(false); }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) onAnswer(false); }}>
      <div className="ns-panel">
        <header className="ns-head">
          <SafetyIcon level="turbo" size={16} />
          <h2 id="sf-turbo-title">Allow full access?</h2>
        </header>
        <p className="sf-turbo-lead">This session can run commands, change files on your Mac and use the network without asking.</p>
        <footer className="ns-foot">
          <button ref={cancel} type="button" className="t-btn ghost" onClick={() => onAnswer(false)}>Cancel</button>
          <button type="button" className="t-btn outline sf-turbo-confirm" onClick={() => onAnswer(true)}>Allow full access</button>
        </footer>
      </div>
    </dialog>
  );
}

/** `confirm()` answers whether Turbo may be turned on now: at once when the explanation was
    confirmed before, else after the owner answers the dialog (`dialog`, to render once). */
export function useTurboGate(): { confirm(): Promise<boolean>; dialog: ReactNode } {
  const [asking, setAsking] = useState<((ok: boolean) => void) | null>(null);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  // Unmounted while it asks: the answer is no.
  useEffect(() => () => { pending.current?.(false); }, []);
  const confirm = useCallback((): Promise<boolean> => {
    if (turboExplained()) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      pending.current?.(false);
      pending.current = resolve;
      setAsking(() => resolve);
    });
  }, []);
  const answer = (ok: boolean) => {
    if (ok) rememberExplained();
    pending.current = null;
    asking?.(ok);
    setAsking(null);
  };
  return { confirm, dialog: asking ? <TurboDialog onAnswer={answer} /> : null };
}
