import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import type { LayoutOp } from '../../../shared/types.ts';
import type { ZoneGroup } from '../components/JumpBox.tsx';
import type { ZoneActivity } from './zoneActivity.ts';
import { mergePickerOrder, pickerOrderKey, readPickerOrder } from './zonePickerOrder.ts';

const key = 'agent-canvas:focused-zone';

export interface ZoneScope {
  pickerGroups: ZoneGroup[];
  /** Who is working, by zone: every working count on the page reads this. */
  activity: ZoneActivity;
  editZone(op: Extract<LayoutOp, { type: 'editZone' }>): Promise<void>;
  orderVisible(ids: string[]): void;
  current: ZoneGroup | null;
  choose(id: string | null): void;
}
// The focused zone renders its existing header actions beside the board camera controls.
export const ZoneActionsHost = createContext<HTMLElement | null>(null);
export const ZoneFocus = createContext<ZoneScope | null>(null);

export function useZoneFocus(groups: ZoneGroup[], ready: boolean, editZone: ZoneScope['editZone'], activity: ZoneActivity): ZoneScope {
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
  const [order, setOrder] = useState(readPickerOrder);
  const pickerGroups = useMemo(() => {
    if (!order.length) return groups;
    const rank = new Map(order.map((id, i) => [id, i]));
    return [...groups].sort((a, b) => (rank.get(a.zone.id) ?? order.length) - (rank.get(b.zone.id) ?? order.length));
  }, [groups, order]);
  const orderVisible = useCallback((ids: string[]) => {
    const next = mergePickerOrder(order, groups.map(g => g.zone.id), ids);
    setOrder(next);
    try { localStorage.setItem(pickerOrderKey, JSON.stringify(next)); } catch { /* Keep this window's order. */ }
  }, [groups, order]);
  const current = groups.find(g => g.zone.id === id) ?? null;
  useEffect(() => { if (ready && id && !current) choose(null); }, [ready, id, current, choose]);
  return useMemo(() => ({ pickerGroups, activity, current, choose, orderVisible, editZone }), [pickerGroups, activity, current, choose, orderVisible, editZone]);
}
