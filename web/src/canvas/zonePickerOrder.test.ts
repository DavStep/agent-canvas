import { expect, it, vi } from 'vitest';
import { mergePickerOrder, readPickerOrder } from './zonePickerOrder.ts';

it('refills only visible slots and keeps a temporarily absent zone in its saved position', () => {
  expect(mergePickerOrder(['a', 'offline', 'b', 'c'], ['a', 'b', 'c', 'new'], ['new', 'a', 'c']))
    .toEqual(['new', 'offline', 'b', 'a', 'c']);
});

it('accepts older profiles without an order and recovers valid ids from a damaged preference', () => {
  const getItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem });
  try {
    for (const saved of [null, 'false', '[invalid']) {
      getItem.mockReturnValue(saved);
      expect(readPickerOrder()).toEqual([]);
    }
    getItem.mockReturnValue('["two", "", 5, "two", "one"]');
    expect(readPickerOrder()).toEqual(['two', 'one']);
  } finally { vi.unstubAllGlobals(); }
});
