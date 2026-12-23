import { expect, it, vi } from 'vitest';
import { StartRequests } from './startRequests.ts';

const key = 'launch:' + 'a'.repeat(32);

it.each(['native', 'codex:thread', 'acp:record'])('binds %s before discovery and refuses duplicate launches', async id => {
  const starts = new StartRequests();
  const send = vi.fn(async () => id);
  const first = starts.submit(key, async hooks => {
    hooks.beforeLaunch();
    hooks.onAllocated(id);
    expect(starts.snapshot(() => [])).toEqual({ [key]: id });
    expect(starts.cancel(key)).toBe(false);
    return send();
  });
  await expect(starts.submit(key, send)).rejects.toThrow('duplicate');
  expect(await first).toBe(id);
  expect(starts.snapshot(() => [])).toEqual({ [key]: id });
  await expect(starts.submit(key, send)).rejects.toThrow('duplicate');
  expect(send).toHaveBeenCalledTimes(1);
});

it('cancels before dispatch, even when validation completes later', async () => {
  const starts = new StartRequests();
  const send = vi.fn();
  const pending = starts.submit(key, async hooks => {
    await Promise.resolve();
    hooks.beforeLaunch();
    return send();
  });
  expect(starts.cancel(key)).toBe(true);
  await expect(pending).rejects.toThrow('cancelled');
  expect(send).not.toHaveBeenCalled();
  expect(starts.cancel(key)).toBe(false);
});

it('distinguishes a lost acknowledgement from a rejected preflight', async () => {
  const starts = new StartRequests();
  await expect(starts.submit(key, async hooks => {
    hooks.beforeLaunch();
    throw new Error('Connection lost');
  })).rejects.toThrow('Delivery unconfirmed.');
  await expect(starts.submit(key, async () => 'retry')).rejects.toThrow('duplicate');
});

it('correlates synchronous queue publication to the request', async () => {
  const starts = new StartRequests();
  await starts.submit(key, async hooks => {
    hooks.beforeLaunch();
    expect(starts.snapshot(() => [{ id: 'run-a', requestKey: key }])).toEqual({ [key]: 'plan:run-a' });
    return 'plan:run-a';
  });
});
