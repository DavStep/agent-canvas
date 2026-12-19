/** Overlap independent filesystem waits without opening a whole directory of files at
    once. Preserve listing order for tied sessions. Drain in-flight reads before a poll
    fails so a retry (or stop) never races a previous poll's cache writes. */
export async function mapFiles<T, R>(files: T[], read: (file: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(files.length, 8) }, async () => {
    while (next < files.length) {
      const i = next++;
      results[i] = await read(files[i]!);
    }
  });
  const failed = (await Promise.allSettled(workers)).find(r => r.status === 'rejected');
  if (failed) throw failed.reason;
  return results;
}
