// The schedules as the main process pushes them (shared/schedule): one subscription for the whole
// page, read by the cards' clock badges and Settings → Routines. No timer of its own: what changes
// with time (the "in 2h" of a next run) is drawn from the board's shared clock.
import { useSyncExternalStore } from 'react';
import { localZone } from '../../../shared/schedule/cron.ts';
import type { ScheduleOp, ScheduleState, ScheduleTargets, ScheduleView } from '../../../shared/schedule/types.ts';

const EMPTY: ScheduleState = { schedules: [], routines: [], zone: typeof Intl === 'undefined' ? 'UTC' : localZone() };
let state: ScheduleState = EMPTY;
let off: (() => void) | null = null;
const listeners = new Set<() => void>();
/** Each card's schedules, worked out once per state. */
let byCard = new Map<string, ScheduleView[]>();
const NONE: ScheduleView[] = [];

const bridge = () => (typeof window === 'undefined' ? undefined : window.canvas);

function set(next: ScheduleState): void {
  state = next;
  byCard = new Map();
  for (const v of next.schedules) {
    if (v.node === null) continue;
    byCard.set(v.node, [...(byCard.get(v.node) ?? []), v]);
  }
  for (const cb of [...listeners]) cb();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  off ??= bridge()?.onSchedules?.(set) ?? null;
  return () => { listeners.delete(cb); };
}

export function useScheduleState(): ScheduleState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/** The schedules whose clock badge goes on this card (its chat, or its project's orchestrator). */
export function useCardSchedules(cardId: string): ScheduleView[] {
  return useSyncExternalStore(subscribe, () => byCard.get(cardId) ?? NONE, () => NONE);
}

const missing = (): Promise<never> => Promise.reject(new Error('Agent canvas: not running inside the app'));

export function scheduleOp(op: ScheduleOp): Promise<unknown> {
  const b = bridge();
  return b ? b.scheduleOp(op) : missing();
}

export function scheduleTargets(): Promise<ScheduleTargets> {
  const b = bridge();
  return b ? b.scheduleTargets() : missing();
}

/** Tests: a state as if pushed. */
export function setScheduleStateForTest(next: ScheduleState): void { set(next); }

/** A rejected handler's message without Electron's prefix. */
export const errorText = (err: unknown): string => {
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
};
