// One ordered set of reversible board actions. The button and the shortcut always
// consume the same entry, before any IPC or React updates triggered by the inverse.
import { useCallback, useEffect, useRef, useState } from 'react';

interface Entry {
  message: string;
  restore(): void;
  /** A manual card move invalidates the saved ordering for just this zone. */
  cardsIn?: string;
}
export type OfferUndo = (action: Entry) => () => void;
type Saved = Entry & { until: number };
const KEEP_MS = 30_000;
const LIMIT = 20;

export function useBoardUndo() {
  const history = useRef<Saved[]>([]);
  const [current, setCurrent] = useState<Saved>();
  const refresh = useCallback(() => {
    const now = Date.now();
    history.current = history.current.filter(entry => entry.until > now).slice(-LIMIT);
    setCurrent(history.current.at(-1));
  }, []);
  const offer = useCallback<OfferUndo>(action => {
    const entry = { ...action, until: Date.now() + KEEP_MS };
    history.current.push(entry);
    refresh();
    // A failed operation withdraws its own undo even if a newer action arrived.
    return () => {
      history.current = history.current.filter(item => item !== entry);
      refresh();
    };
  }, [refresh]);
  const invalidateCards = useCallback((zone: string) => {
    history.current = history.current.filter(item => item.cardsIn !== zone);
    refresh();
  }, [refresh]);
  const consume = useCallback((restore: boolean) => {
    if (!current || history.current.at(-1) !== current) return;
    history.current.pop();
    refresh();
    if (restore && current.until > Date.now()) current.restore();
  }, [current, refresh]);
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(refresh, Math.max(0, current.until - Date.now()));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable], .side-panel, .chat-screen, dialog, .mb-tile')) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      consume(true);
    };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey); };
  }, [current, consume, refresh]);
  return { offer, invalidateCards, toast: current && {
    message: current.message, onUndo: () => consume(true), onDismiss: () => consume(false),
  } };
}
