import { expect, it } from 'vitest';
import { mapFiles } from './mapFiles.ts';

it('limits simultaneous reads and keeps the original order through out-of-order completions', async () => {
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  const ids = Array.from({ length: 40 }, (_, i) => i);
  let started = 0;
  const reading = mapFiles(ids, async i => {
    started++;
    if (i === 0) await first;
    if (i === 39) release();
    return i;
  });
  expect(started).toBe(8);
  expect(await reading).toEqual(ids);
  expect(await mapFiles([], async () => 0)).toEqual([]);
});

it('does not finish a failed poll while another reader can still change its cache', async () => {
  let drained = false;
  const read = mapFiles([1, 2], async i => {
    if (i === 1) throw new Error('read failed');
    await new Promise(resolve => setTimeout(resolve, 5));
    drained = true;
  });
  await expect(read).rejects.toThrow('read failed');
  expect(drained).toBe(true);
});
