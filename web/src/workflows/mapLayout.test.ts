import { expect, it } from 'vitest';
import { mapLayout, origin, taskKey } from './mapLayout.ts';
import type { MapStep } from './boardMaps.ts';

it.each([300, 920])('shares 49 true handoffs without folding in a prerequisite at width %i', width => {
  const steps: MapStep[] = Array.from({ length: 49 }, (_, i) => ({ id: String(i), title: 'Worker', state: 'Done',
    planStatus: 'done', handoff: { from: null }, after: i === 48 ? ['2'] : [] }));
  const graph = mapLayout(steps, width);
  expect(graph.width).toBeLessThanOrEqual(width);
  expect(graph.trunks?.map(t => t.from)).toEqual([origin]);
  const branches = graph.edges.filter(e => e.kind === 'handoff');
  expect(branches).toHaveLength(49);
  expect(new Set(branches.map(e => e.points[0]!.x)).size).toBe(1);
  expect(branches.every(e => e.points.length === 2 && e.points[0]!.y === e.points[1]!.y)).toBe(true);
  expect(graph.edges.filter(e => e.kind === 'prerequisite')).toMatchObject([{ from: taskKey('2'), to: taskKey('48') }]);
});
