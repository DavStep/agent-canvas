import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useCallState } from '../voice/useCall.tsx';
import { canDictate, startDictation, withSpoken } from './dictation.ts';

export function useComposerDictation({ field, onText, onError, disabled, enabled = true, showUnavailable = false }: {
  field: RefObject<HTMLTextAreaElement | null>;
  onText(text: string): void;
  onError(reason: string | null): void;
  disabled: boolean;
  enabled?: boolean;
  showUnavailable?: boolean;
}) {
  const call = useCallState();
  const [available, setAvailable] = useState(false);
  const [listening, setListening] = useState(false);
  const base = useRef('');
  const listener = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void canDictate().then(ok => { if (live) setAvailable(ok); });
    return () => { live = false; };
  }, [enabled]);

  const stop = useCallback(() => { listener.current?.(); }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => { if (disabled || !enabled || call.on) stop(); }, [disabled, enabled, call.on, stop]);

  const toggle = () => {
    if (listening) { stop(); return; }
    base.current = field.current?.value ?? '';
    onError(null);
    setListening(true);
    listener.current = startDictation({
      onPartial: heard => onText(withSpoken(base.current, heard)),
      onFinal: heard => { base.current = withSpoken(base.current, heard); onText(base.current); },
      onEnd: reason => { listener.current = null; setListening(false); if (reason) onError(reason); },
    });
    field.current?.focus();
  };

  const label = listening ? 'Stop dictating' : 'Dictate';
  const title = !available ? 'Dictation is unavailable on this device' : call.on ? 'Microphone in use by a call' : label;
  const button = enabled && (available || showUnavailable) && (
    <button type="button" className={`cp-round cp-mic${listening ? ' is-on' : ''}`} data-testid="composer-dictate"
      aria-label={label} title={title} aria-pressed={listening} disabled={disabled || !available || call.on} onClick={toggle}>
      <svg className="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    </button>
  );
  const edit = (text: string) => {
    if (listening) base.current = text;
    onText(text);
  };
  return { button, listening, edit, stop };
}
