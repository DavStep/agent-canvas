// A finished plan quieting down on the page (shared/plans.ts planPhase, docs/plans.md): whether the
// owner has seen it since it settled (opened its chat), kept in this page's storage, and its phase
// now, with one timer to the next change rather than a ticking clock.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { planPhase, type PlanPhase, type PlanView } from '../../../shared/plans.ts';

const KEY = 'agent-canvas:plans-seen';
const MAX = 200;
const listeners = new Set<() => void>();
let cache: Record<string, number> | null = null;

function read(): Record<string, number> {
  if (cache) return cache;
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}');
    cache = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number'))
      : {};
  } catch { cache = {}; }
  return cache;
}

/** The owner saw `owner`'s plan at `at` (its chat was open). */
export function markPlanSeen(owner: string, at: number): void {
  const seen = read();
  if ((seen[owner] ?? 0) >= at) return;
  const next = Object.fromEntries(Object.entries({ ...seen, [owner]: at }).sort((a, b) => b[1] - a[1]).slice(0, MAX));
  cache = next;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or off: seen for this page only */ }
  for (const cb of listeners) cb();
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

export function usePlanSeen(owner: string | undefined): number | undefined {
  const get = () => (owner ? read()[owner] : undefined);
  return useSyncExternalStore(subscribe, get, get);
}

/** The plan's phase now; re-read once when it next changes. `now` is for tests. */
export function usePlanPhase(view: Pick<PlanView, 'settledAt'> | undefined, seenAt: number | undefined, now: () => number = Date.now): PlanPhase {
  const [, wake] = useState(0);
  const at = view ? planPhase(view, now(), seenAt) : { phase: 'open' as const, next: null };
  useEffect(() => {
    if (at.next === null) return;
    const t = setTimeout(() => wake((n) => n + 1), Math.max(0, at.next - now()) + 50);
    return () => clearTimeout(t);
  }, [at.next, at.phase, now]);
  return at.phase;
}

/** For tests: forget what was seen. */
export function resetPlanSeen(): void { cache = {}; try { globalThis.localStorage?.removeItem(KEY); } catch { /* none */ } }
