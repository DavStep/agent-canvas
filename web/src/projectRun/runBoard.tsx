import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ZonePlace } from '../../../shared/boardItems.ts';
import type { ZoneItem } from '../board/ZoneItems.tsx';
import type { PanZoom } from '../canvas/usePanZoom.ts';
import type { Size } from './deviceFrame.ts';

interface Slot extends ZonePlace, Size { automatic?: boolean; id: string; host(el: HTMLDivElement | null): void }
export const RunBoard = createContext<{ view: PanZoom; register(id: string, slot: Slot | null): void } | null>(null);

// In a focused project, terminal results have the same movable heading as web results.
export function RunOutput({ zone, target, children }: { zone?: string; target: string; children: ReactNode }) {
  const register = useContext(RunBoard)?.register;
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const id = 'run-output:' + target;
  useLayoutEffect(() => {
    if (!zone || !register) return;
    register(id, { id, zone, automatic: true, col: 0, top: 0, width: 480, height: 180, host: setHost });
    return () => register(id, null);
  }, [id, zone, register]);
  return zone && register ? host && createPortal(<div style={{ width: 480 }}>{children}</div>, host) : children;
}

// A moved Run result contributes an ordinary tile to the destination zone's layout.
// The Run subscription and native guest stay with the result as its DOM slot changes.
export function useRunBoard(view: PanZoom) {
  const [slots, setSlots] = useState<ReadonlyMap<string, Slot>>(() => new Map());
  const register = useCallback((id: string, slot: Slot | null) => {
    setSlots(previous => {
      if (!slot && !previous.has(id)) return previous;
      const next = new Map(previous);
      if (slot) next.set(id, slot); else next.delete(id);
      return next;
    });
  }, []);
  const context = useMemo(() => ({ view, register }), [view, register]);
  const zoneItems = useMemo(() => {
    const map = new Map<string, ZoneItem[]>();
    for (const slot of slots.values()) {
      const list = map.get(slot.zone) ?? [];
      list.push({ ...slot, node: <div ref={slot.host} /> });
      map.set(slot.zone, list);
    }
    return map;
  }, [slots]);
  return { context, zoneItems };
}
