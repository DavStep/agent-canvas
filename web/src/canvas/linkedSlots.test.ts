import { expect, it } from 'vitest';
import { dependencyKey, groupLinkedSlots } from './linkedSlots.ts';
const link = (from: string, to: string) => ({ from, to });

it('places parallel inputs together with the waiting chat one column downstream', () => {
  const slots = { columns: [['wait', 'a'], ['near', 'b'], ['other'], ['far', 'c']], earlier: ['old'] };
  const links = [link('near', 'wait'), link('far', 'wait'), link('wait', 'ship'), link('other-zone', 'far')];
  const grouped = groupLinkedSlots(slots, links);
  expect(grouped).toEqual({ columns: [['near', 'far', 'a'], ['wait', 'b'], ['other'], ['c']], earlier: ['old'] });
  expect(groupLinkedSlots(grouped, links)).toEqual(grouped);
  expect(groupLinkedSlots(slots, links, new Set(links.map(dependencyKey)))).toBe(slots);
});

it('keeps forks and joins in dependency order and wraps long chains within five columns', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const links = [link('a', 'b'), link('a', 'c'), link('b', 'd'), link('c', 'd'), link('d', 'e'), link('e', 'f'), link('f', 'g')];
  expect(groupLinkedSlots({ columns: [ids], earlier: [] }, links).columns).toEqual([['a'], ['b', 'c'], ['d'], ['e'], ['f', 'g']]);
});

it('orders parallel branches by their parents so their connectors do not cross', () => {
  const links = [link('start', 'a'), link('start', 'b'), link('a', 'one'), link('b', 'two')];
  const slots = { columns: [['start'], ['a', 'b'], ['two', 'one']], earlier: [] };
  expect(groupLinkedSlots(slots, links).columns).toEqual([['start'], ['a', 'b'], ['one', 'two']]);
});
