import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import type { ZoneGroup } from '../components/JumpBox.tsx';

const key = 'agent-canvas:focused-zone';

export interface ZoneScope {
  groups: ZoneGroup[];
  current: ZoneGroup | null;
  choose(id: string | null): void;
}
// The focused zone renders its existing header actions beside the board camera controls.
export const ZoneActionsHost = createContext<HTMLElement | null>(null);
export const ZoneFocus = createContext<ZoneScope | null>(null);

export function useZoneFocus(groups: ZoneGroup[], ready: boolean): ZoneScope {
  const [id, setId] = useState(() => {
    try { return localStorage.getItem(key); } catch { return null; }
  });
  const choose = useCallback((next: string | null) => {
    setId(next);
    try {
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
    } catch { /* A window without storage can still focus zones. */ }
  }, []);
  const current = groups.find(g => g.zone.id === id) ?? null;
  useEffect(() => { if (ready && id && !current) choose(null); }, [ready, id, current, choose]);
  return useMemo(() => ({ groups, current, choose }), [groups, current, choose]);
}
