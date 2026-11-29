// Route in board pixels. The search grid follows the edges of cards, so even the narrow
// gaps between masonry columns are usable and its size is independent of the zoom level.
import type { Box, Line, Pt } from './links.ts';

type Side = 'left' | 'right' | 'top' | 'bottom';
type Port = { box: Box; side: Side; offset: number; peer: number; key: string };
type Rect = { left: number; right: number; top: number; bottom: number };
type Segment = [Pt, Pt];
const CLEAR = 3;
const dist = (a: Pt, b: Pt) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
const center = (b: Box): Pt => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const horizontal = (side: Side) => side === 'left' || side === 'right';

function sides(a: Box, b: Box): [Side, Side] {
  const dx = center(b).x - center(a).x;
  const dy = center(b).y - center(a).y;
  const gapX = Math.abs(dx) - (a.width + b.width) / 2;
  const gapY = Math.abs(dy) - (a.height + b.height) / 2;
  if (gapX >= 0 && (gapY < 0 || Math.abs(dx) >= Math.abs(dy))) return dx > 0 ? ['right', 'left'] : ['left', 'right'];
  return dy > 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

function anchor({ box, side, offset }: Port, clearance = 0): Pt {
  const p = center(box);
  if (horizontal(side)) return { x: side === 'left' ? box.x - clearance : box.x + box.width + clearance, y: p.y + offset };
  return { x: p.x + offset, y: side === 'top' ? box.y - clearance : box.y + box.height + clearance };
}

function hits(a: Pt, b: Pt, r: Rect) {
  if (a.x === b.x) return a.x > r.left && a.x < r.right && Math.min(a.y, b.y) < r.bottom && Math.max(a.y, b.y) > r.top;
  return a.y > r.top && a.y < r.bottom && Math.min(a.x, b.x) < r.right && Math.max(a.x, b.x) > r.left;
}

// Penalize sharing the same strip of gutter more heavily than a single crossing.
function crowding(a: Pt, b: Pt, used: Segment[]) {
  let cost = 0;
  const vertical = a.x === b.x;
  for (const [p, q] of used) {
    if (vertical === (p.x === q.x)) {
      const axis = vertical ? 'y' : 'x';
      const across = vertical ? 'x' : 'y';
      if (Math.abs(a[across] - p[across]) >= 2.8) continue;
      const overlap = Math.min(Math.max(a[axis], b[axis]), Math.max(p[axis], q[axis]))
        - Math.max(Math.min(a[axis], b[axis]), Math.min(p[axis], q[axis]));
      cost += Math.max(0, overlap) * 2;
    } else {
      const [v, w, h, j] = vertical ? [a, b, p, q] : [p, q, a, b];
      if (v.x >= Math.min(h.x, j.x) && v.x <= Math.max(h.x, j.x) && h.y >= Math.min(v.y, w.y) && h.y <= Math.max(v.y, w.y)) cost += 8;
    }
  }
  return cost;
}

function simplify(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const b = out.at(-1);
    if (b && !dist(b, p)) continue;
    const a = out.at(-2);
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

type Step = { at: number; cost: number; score: number; prev?: Step };
// Binary min-heap for the open A* steps.
function push(heap: Step[], step: Step) {
  let i = heap.length;
  heap.push(step);
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (heap[parent]!.score <= step.score) break;
    heap[i] = heap[parent]!;
    i = parent;
  }
  heap[i] = step;
}
function pop(heap: Step[]) {
  const first = heap[0]!;
  const last = heap.pop()!;
  if (heap.length) {
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && heap[child + 1]!.score < heap[child]!.score) child++;
      if (last.score <= heap[child]!.score) break;
      heap[i] = heap[child]!;
      i = child;
    }
    heap[i] = last;
  }
  return first;
}

function search(a: Pt, b: Pt, rects: Rect[], used: Segment[], margin: number, startHorizontal: boolean, endHorizontal: boolean): Pt[] | null {
  const xmin = Math.min(a.x, b.x) - margin, xmax = Math.max(a.x, b.x) + margin;
  const ymin = Math.min(a.y, b.y) - margin, ymax = Math.max(a.y, b.y) + margin;
  const local = rects.filter(r => r.left <= xmax && r.right >= xmin && r.top <= ymax && r.bottom >= ymin);
  const axis = (values: number[], min: number, max: number) =>
    [...new Set([min, max, ...values.filter(n => n >= min && n <= max)])].sort((a, b) => a - b);
  const xs = axis([a.x, b.x, (a.x + b.x) / 2, ...local.flatMap(r => [r.left, r.right])], xmin, xmax);
  const ys = axis([a.y, b.y, (a.y + b.y) / 2, ...local.flatMap(r => [r.top, r.bottom])], ymin, ymax);
  const nx = xs.length;
  const cell = (p: Pt) => ys.indexOf(p.y) * nx + xs.indexOf(p.x);
  const point = (i: number): Pt => ({ x: xs[i % nx]!, y: ys[Math.floor(i / nx)]! });
  // A cell edge only needs to test boxes spanning its row or column.
  const rows = ys.map(y => local.filter(r => y > r.top && y < r.bottom));
  const cols = xs.map(x => local.filter(r => x > r.left && x < r.right));
  const goal = cell(b);
  const first = { at: cell(a) * 2 + Number(startHorizontal), cost: 0, score: dist(a, b) };
  const queue: Step[] = [first];
  const best = new Map([[first.at, 0]]);
  while (queue.length) {
    const step = pop(queue);
    if (best.get(step.at) !== step.cost) continue;
    const i = Math.floor(step.at / 2);
    if (i === goal) {
      const path: Pt[] = [];
      for (let s: Step | undefined = step; s; s = s.prev) path.push(point(Math.floor(s.at / 2)));
      return path.reverse();
    }
    const p = point(i);
    const neighbors = [];
    if (i % nx > 0) neighbors.push(i - 1);
    if (i % nx + 1 < nx) neighbors.push(i + 1);
    if (i >= nx) neighbors.push(i - nx);
    if (i + nx < nx * ys.length) neighbors.push(i + nx);
    for (const j of neighbors) {
      const q = point(j);
      const blockers = p.y === q.y ? rows[Math.floor(i / nx)]! : cols[i % nx]!;
      if (blockers.some(r => hits(p, q, r))) continue;
      const dir = Number(p.y === q.y);
      const turn = dir !== step.at % 2 ? 10 : 0;
      const arrival = j === goal && dir !== Number(endHorizontal) ? 10 : 0;
      const cost = step.cost + dist(p, q) + turn + arrival + crowding(p, q, used);
      const at = j * 2 + dir;
      if (cost >= (best.get(at) ?? Infinity)) continue;
      best.set(at, cost);
      push(queue, { at, cost, score: cost + dist(q, b), prev: step });
    }
  }
  return null;
}

const xy = (p: Pt) => `${p.x} ${p.y}`;
function toward(a: Pt, b: Pt, length: number): Pt {
  const fraction = length / (dist(a, b) || 1);
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
}

function draw(points: Pt[], target: Port) {
  const start = points[0]!;
  const end = points.at(-1)!;
  let d = `M${xy(start)}`;
  let longest = 0;
  let mid = start;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!, p = points[i]!, next = points[i + 1];
    const length = dist(prev, p);
    if (length > longest) { longest = length; mid = toward(prev, p, length / 2); }
    if (!next) { d += `L${xy(p)}`; break; }
    const radius = Math.min(8, length / 2, dist(p, next) / 2);
    d += `L${xy(toward(p, prev, radius))}Q${xy(p)} ${xy(toward(p, next, radius))}`;
  }
  const base = anchor(target, 4);
  const dx = horizontal(target.side) ? 0 : 2.6;
  const dy = horizontal(target.side) ? 2.6 : 0;
  const arrow = `M${base.x - dx} ${base.y - dy}L${xy(end)}L${base.x + dx} ${base.y + dy}`;
  return { d, start, arrow, mid, points };
}

export function routeLinks(lines: readonly Pick<Line, 'key' | 'from' | 'to'>[], cards: Map<string, Box>, obstacles: Box[] = []) {
  const routes = new Map<string, ReturnType<typeof draw>>();
  const rects = [...cards.values(), ...obstacles].map(b => ({
    left: b.x - CLEAR, top: b.y - CLEAR, right: b.x + b.width + CLEAR, bottom: b.y + b.height + CLEAR,
  }));
  const sidesOf = new Map<string, Port[]>();
  const ports = new Map<string, [Port, Port]>();
  const port = (id: string, box: Box, side: Side, other: Box, key: string) => {
    const group = JSON.stringify([id, side]);
    const p = { box, side, key, peer: horizontal(side) ? center(other).y : center(other).x, offset: 0 };
    if (!sidesOf.has(group)) sidesOf.set(group, []);
    sidesOf.get(group)!.push(p);
    return p;
  };
  for (const line of lines) {
    const a = cards.get(line.from), b = cards.get(line.to);
    if (!a || !b || line.from === line.to) continue;
    const [s, t] = sides(a, b);
    ports.set(line.key, [port(line.from, a, s, b, line.key), port(line.to, b, t, a, line.key)]);
  }
  for (const group of sidesOf.values()) {
    group.sort((a, b) => a.peer - b.peer || a.key.localeCompare(b.key));
    group.forEach((p, i) => {
      const room = horizontal(p.side) ? p.box.height : p.box.width;
      p.offset = (i - (group.length - 1) / 2) * Math.min(10, Math.max(0, room - 24) / Math.max(1, group.length - 1));
    });
  }

  const used: Segment[] = [];
  for (const [key, [source, target]] of ports) {
    const a = anchor(source, CLEAR), b = anchor(target, CLEAR);
    // A moving card can cover the other port entirely, leaving no legal exit this frame.
    const covered = (p: Pt) => rects.some(r => p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom);
    if (covered(a) || covered(b)) continue;
    const sideways = horizontal(source.side);
    const half = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const direct = simplify(sideways
      ? [a, { x: half.x, y: a.y }, { x: half.x, y: b.y }, b]
      : [a, { x: a.x, y: half.y }, { x: b.x, y: half.y }, b]);
    const blocked = direct.some((p, i) => i > 0 && (rects.some(r => hits(direct[i - 1]!, p, r)) || crowding(direct[i - 1]!, p, used) > 0));
    let path: Pt[] | null = direct;
    if (blocked) {
      path = search(a, b, rects, used, 16, sideways, horizontal(target.side))
        ?? search(a, b, rects, used, 256, sideways, horizontal(target.side));
      if (!path) {
        // A whole wall of cards can be taller than any individual box.
        const extent = rects.reduce((m, r) => Math.max(m, a.x - r.left, r.right - a.x, a.y - r.top, r.bottom - a.y), 0);
        path = search(a, b, rects, used, extent + CLEAR, sideways, horizontal(target.side));
      }
    }
    // During a drag cards can physically overlap. Resume the line once its ports are clear.
    if (!path) continue;
    const points = simplify([anchor(source), ...path, anchor(target)]);
    for (let i = 1; i < points.length; i++) used.push([points[i - 1]!, points[i]!]);
    routes.set(key, draw(points, target));
  }
  return routes;
}
