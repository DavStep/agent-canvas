import { expect, it } from 'vitest';
import { RecentCache } from './recentCache.ts';

it('evicts the least recently used entry across reads, replacements and deletes', () => {
  const cache = new RecentCache<string, number>(2);
  cache.set('first', 1);
  cache.set('second', 2);
  expect(cache.get('first')).toBe(1);
  cache.set('third', 3);
  expect(cache.get('second')).toBeUndefined();
  cache.set('first', 4);
  cache.set('fourth', 5);
  expect(cache.get('third')).toBeUndefined();
  cache.delete('fourth');
  expect(cache.get('fourth')).toBeUndefined();
  expect(cache.get('first')).toBe(4);
});
