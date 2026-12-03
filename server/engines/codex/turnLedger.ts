// The provider's abort record does not identify who stopped the turn. Keep the identity
// of turns served by our stdio child and Stop requests made here across a host restart.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { defaultProbe, parseStart, type Probe } from '../../adapter/liveness.ts';
import type { SessionInterruption } from '../../../shared/types.ts';

export class CodexTurnLedger {
  private readonly db: DatabaseSync;
  private starts = new Map<number, number | null>();
  private lastProbe = -Infinity;

  constructor(file: string, private readonly probe: Probe = defaultProbe) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec('CREATE TABLE IF NOT EXISTS turns (thread TEXT PRIMARY KEY, turn TEXT NOT NULL, pid INTEGER, at INTEGER NOT NULL, manual INTEGER NOT NULL DEFAULT 0, loss TEXT)');
  }

  started(thread: string, turn: string, pid: number | undefined, at: number): void {
    this.db.prepare(`INSERT INTO turns(thread, turn, pid, at) VALUES(?,?,?,?)
      ON CONFLICT(thread) DO UPDATE SET turn=excluded.turn,pid=excluded.pid,at=excluded.at,manual=0,loss=NULL
      WHERE turns.turn != excluded.turn`).run(thread, turn, pid ?? null, at);
  }

  stopRequested(thread: string, turn: string, requested: boolean): void {
    this.db.prepare('UPDATE turns SET manual=? WHERE thread=? AND turn=?').run(Number(requested), thread, turn);
  }

  lost(thread: string, turn: string, loss: SessionInterruption): void {
    this.db.prepare('UPDATE turns SET loss=? WHERE thread=? AND turn=? AND manual=0').run(JSON.stringify(loss), thread, turn);
  }

  completed(thread: string, turn: string): void {
    this.db.prepare('DELETE FROM turns WHERE thread=? AND turn=?').run(thread, turn);
  }

  turns(): Map<string, string> {
    return new Map(this.db.prepare('SELECT thread, turn FROM turns').all().map(r => [String(r.thread), String(r.turn)]));
  }

  /** After a relaunch, an unrelated process can have inherited an old worker's PID.
   * Probe all current workers together and allow for the whole-second precision of ps. */
  async refreshWorkers(now: number): Promise<void> {
    const pids = this.db.prepare('SELECT DISTINCT pid FROM turns WHERE manual=0 AND loss IS NULL AND pid IS NOT NULL')
      .all().map(row => Number(row.pid)).filter(pid => this.probe.pidAlive(pid));
    if (now >= this.lastProbe && now - this.lastProbe < 30_000 && pids.every(pid => this.starts.has(pid))) return;
    const times = await this.probe.startTimes(pids);
    this.starts = new Map(pids.map(pid => [pid, parseStart(times.get(pid) ?? '')]));
    this.lastProbe = now;
  }

  reconcile(thread: string, turn: string | null | undefined, status: string, startedAt?: number | null, observedAt = Date.now()): { live?: boolean; hydrating?: boolean; loss?: SessionInterruption } {
    const row = this.db.prepare('SELECT turn, pid, at, manual, loss FROM turns WHERE thread=?').get(thread);
    if (!row) return {};
    if (!turn || turn !== row.turn) {
      // The index may still show the preceding turn. A different, later provider start
      // supersedes this receipt; a missing row or a renamed thread cannot do so.
      if (turn && startedAt != null && startedAt >= Math.floor(Number(row.at) / 1000) + 1) {
        this.completed(thread, String(row.turn));
        return {};
      }
      return { hydrating: true };
    }
    if (status === 'completed' || status === 'failed') {
      this.completed(thread, turn);
      return {};
    }
    if (row.manual) {
      if (status === 'interrupted') this.completed(thread, turn);
      return {};
    }
    if (typeof row.loss === 'string') return { loss: JSON.parse(row.loss) as SessionInterruption };
    if (status === 'inProgress') {
      if (row.pid === null) return {};
      const pid = Number(row.pid);
      if (this.probe.pidAlive(pid)) {
        const born = this.starts.get(pid);
        if (born == null) return { hydrating: true };
        if (born <= Number(row.at)) return { live: true };
      }
    }
    if (status !== 'inProgress' && status !== 'interrupted') return {};
    const reason = status === 'interrupted' ? 'Codex recorded an interruption before the turn finished.'
      : 'The Codex process running this turn exited before it finished.';
    const loss: SessionInterruption = { kind: 'killed', reason, at: observedAt, resetsAt: null };
    this.lost(thread, turn, loss);
    return { loss };
  }

  close(): void { this.db.close(); }
}
