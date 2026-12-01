// The gallery's "Change values" (gallery.tsx): round n moves every figure by a factor that differs per
// round and per item, and reorders the canvas's sessions. Shared with gallery.browser.test.ts.
import type { Block } from '../../../shared/widgets/schema.ts';
import type { Snapshot } from '../../../shared/types.ts';
import { FIXTURE_SESSIONS, FIXTURE_SNAPSHOT } from './fixtures.ts';

/** Round n of "Change values": every figure moves by a factor that differs per round. */
export const factor = (n: number, i: number) => (n === 0 ? 1 : 0.55 + ((n * 7 + i * 13) % 10) / 10);

export function vary(block: Block, n: number): Block {
  if (n === 0) return block;
  switch (block.type) {
    case 'stats': return { ...block, items: block.items.map((it, i) => {
      const v = Number(it.value.replace(/[^0-9.]/g, ''));
      return Number.isFinite(v) && /\d/.test(it.value) ? { ...it, value: it.value.replace(/[0-9][0-9.,]*/, String(Math.round(v * factor(n, i)))) } : it;
    }) };
    case 'chart': return { ...block,
      ...(block.items ? { items: block.items.map((it, i) => ({ ...it, value: Math.round(it.value * factor(n, i) * 10) / 10 })) } : {}),
      ...(block.series ? { series: block.series.map((s, si) => ({ ...s, values: s.values.map((v, i) => Math.round(v * factor(n, i + si) * 10) / 10) })) } : {}) };
    case 'timeline': return block.steps ? { ...block, steps: block.steps.map((st, i) => ({ ...st, status: i < n % (block.steps!.length + 1) ? 'done' : st.status })) } : block;
    default: return block;
  }
}

export function snapshotFor(n: number): Snapshot {
  if (n === 0) return FIXTURE_SNAPSHOT;
  // Sessions change state and order, so bound status rows move and recount.
  const sessions = [...FIXTURE_SESSIONS].reverse().map((s, i) => (i === n % FIXTURE_SESSIONS.length ? { ...s, state: 'needs_you', need: 'permission' } : s));
  return { ...FIXTURE_SNAPSHOT, sessions } as Snapshot;
}
