import { planId } from '../shared/runs.ts';

// One owner submission can be visible to discovery before its IPC reply. Keep only
// identities here, never prompts or images. A cancelled preflight cannot dispatch.
export class StartRequests {
  private active = new Map<string, { cancel(): void; committed: boolean; id: string }>();
  private recent = new Map<string, string>();

  cancel(key: unknown) {
    const entry = typeof key === 'string' && this.active.get(key);
    if (!entry || entry.committed) return false;
    entry.cancel();
    return true;
  }

  snapshot(runs: () => readonly { id: string; requestKey?: string }[]) {
    if (!this.active.size && !this.recent.size) return;
    const bindings: Record<string, string> = {};
    // A push queued by the Store can overtake the invoke response.
    for (const [key, id] of this.recent) if (id) bindings[key] = id;
    if (!this.active.size) return Object.keys(bindings).length ? bindings : undefined;
    for (const [key, entry] of this.active) if (entry.id) bindings[key] = entry.id;
    // queue() publishes synchronously, before returning the run to its caller.
    for (const run of runs()) if (run.requestKey && this.active.has(run.requestKey)) bindings[run.requestKey] = planId(run.id);
    return bindings;
  }

  async submit(key: unknown, start: (hooks: { beforeLaunch(): void; onAllocated(id: string): void }) => Promise<string>) {
    if (key === undefined) return start({ beforeLaunch() {}, onAllocated() {} });
    if (typeof key !== 'string' || !/^launch:[a-f0-9]{32}$/.test(key) || this.active.has(key) || this.recent.has(key))
      throw new Error('Invalid or duplicate session request.');
    const stop = new AbortController();
    const entry = { committed: false, id: '', cancel: () => stop.abort(new Error('Start cancelled.')) };
    const cancelled = new Promise<never>((_, reject) => {
      stop.signal.addEventListener('abort', () => reject(stop.signal.reason), { once: true });
    });
    this.active.set(key, entry);
    try {
      const launch = start({
        beforeLaunch() {
          stop.signal.throwIfAborted();
          entry.committed = true;
        },
        onAllocated(id) { entry.id = id; },
      });
      const id = await Promise.race([launch, cancelled]);
      entry.id = id;
      return id;
    } catch (err) {
      // A transport failure after dispatch is not proof that the first turn failed.
      if (entry.committed) throw new Error('Delivery unconfirmed. ' + (err instanceof Error ? err.message : String(err)));
      throw err;
    } finally {
      this.active.delete(key);
      this.recent.set(key, entry.id);
      // Retain only a short handoff window, never a growing history in each push.
      if (entry.id) setTimeout(() => {
        if (this.recent.get(key) === entry.id) this.recent.set(key, '');
      }, 5000).unref();
      if (this.recent.size > 128) this.recent.delete(this.recent.keys().next().value!);
    }
  }
}
