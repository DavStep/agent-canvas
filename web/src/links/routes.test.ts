import { describe, expect, it } from 'vitest';
import { routeLinks } from './routes.ts';
import type { Box, Line, Pt } from './links.ts';

const card = (x: number, y = 0, height = 120): Box => ({ x, y, width: 232, height });
const edge = (from: string, to: string): Line => ({ key: from + to, runId: to, from, to, state: 'done' });

function expectClear(points: Pt[], boxes: Box[]) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    expect(a.x === b.x || a.y === b.y).toBe(true);
    for (const box of boxes) {
      // Open interiors so a port may sit exactly on the rim.
      const inside = Math.min(a.x, b.x) < box.x + box.width && Math.max(a.x, b.x) > box.x
        && Math.min(a.y, b.y) < box.y + box.height && Math.max(a.y, b.y) > box.y;
      expect(inside).toBe(false);
    }
  }
}

describe('board link routing', () => {
  it('routes through gutters around an intervening stack and separates arrivals', () => {
    const cards = new Map([['wait', card(0, 0, 194)], ['near', card(244, 0, 82)], ['idle', card(244, 94)],
      ['middle', card(488, 0, 208)], ['far', card(732, 0, 208)]]);
    const lines = [edge('near', 'wait'), edge('far', 'wait')];
    const routes = routeLinks(lines, cards);
    expect(routes.size).toBe(2);
    const [a, b] = [...routes.values()];
    expect(a!.points.at(-1)).not.toEqual(b!.points.at(-1));
    expect(b!.d).toContain('Q');
    for (const path of routes.values()) expectClear(path.points, [...cards.values()]);
  });

  it('routes a vertical link around a preview and keeps the remove button on the path', () => {
    const cards = new Map([['a', card(-10, -220)], ['b', card(-10, 320)]]);
    const tile = { x: -90, y: 30, width: 500, height: 180 };
    const path = routeLinks([edge('a', 'b')], cards, [tile]).get('ab')!;
    expectClear(path.points, [tile, ...cards.values()]);
    expect(path.points.some((p, i) => {
      const q = path.points[i + 1];
      return q && path.mid.x === (p.x + q.x) / 2 && path.mid.y === (p.y + q.y) / 2;
    })).toBe(true);
  });
});
