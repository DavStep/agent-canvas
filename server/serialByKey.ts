/** Keep the order within one conversation or project. A failure belongs to its caller
    and cannot prevent the next command. Idle keys retain no promises. */
export class SerialByKey {
  private readonly pending = new Map<string, Promise<unknown>>();

  dispatch<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(key);
    const next = (previous ?? Promise.resolve()).catch(() => {}).then(run);
    this.pending.set(key, next);
    const release = () => { if (this.pending.get(key) === next) this.pending.delete(key); };
    next.then(release, release);
    return next;
  }
}
