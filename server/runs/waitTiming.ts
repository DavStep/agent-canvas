// Count intervals the scheduler actually observed. Startup, sleep and launch gaps stay unmeasured.
import type { WaitCause, WaitSample } from '../agent/routingMetrics.ts';
export type QueuePhase = 'dependency' | WaitCause;
interface Timing { at: number; phase?: QueuePhase; dependency: number; causes: Record<WaitCause, number> }
export class WaitTiming {
  private rows = new Map<string, Timing>();
  observe(id: string, phase: QueuePhase | undefined, at: number) {
    const row = this.rows.get(id) ?? { at, dependency: 0, causes: { capacity: 0, approval: 0, other: 0 } };
    const delta = at - row.at;
    if (delta >= 0 && delta <= 10_000 && row.phase) {
      if (row.phase === 'dependency') row.dependency += delta;
      else row.causes[row.phase] += delta;
    }
    Object.assign(row, { at, phase });
    this.rows.set(id, row);
  }
  keep(ids: Set<string>) { for (const id of this.rows.keys()) if (!ids.has(id)) this.rows.delete(id); }
  finish(id: string, created: number, at: number, destination: string): WaitSample {
    const row = this.rows.get(id);
    this.rows.delete(id);
    const causes = row?.causes ?? { capacity: 0, approval: 0, other: 0 };
    const ready = causes.capacity + causes.approval + causes.other;
    const dependency = row?.dependency ?? 0;
    return { dependency, ready, unknown: Math.max(0, at - created - dependency - ready), causes, destination };
  }
}
