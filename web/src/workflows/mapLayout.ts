import dagre from '@dagrejs/dagre';
import { RecentCache } from '../../../shared/recentCache.ts';
import type { MapStep } from './boardMaps.ts';

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
type Edge = { from: string; to: string; kind: 'prerequisite' | 'handoff'; points: Point[] };
export interface MapLayout { boxes: Map<string, Box>; edges: Edge[]; width: number; height: number }
export const origin = 'origin';
export const taskKey = (id: string) => 'step:' + id;
const cache = new RecentCache<string, MapLayout>(32);
const NODE_W = 188;
const NODE_H = 90;
const MAX_W = 840;
export const MAX_GRAPH_HEIGHT = 660;

// For narrow hosts or unusually large histories, keep text at normal size. Route each
// overlapping interval via a separate track beside the boxes; arrows end on the destination.
function stacked(ids: string[], edges: Edge[], width: number): MapLayout {
  const index = new Map(ids.map((id, i) => [id, i]));
  const ends: number[] = [];
  const tracks = new Map<Edge, number>();
  const incoming = new Map<string, number>();
  const entryPort = new Map<Edge, number>();
  const firstRow = (e: Edge) => Math.min(index.get(e.from)!, index.get(e.to)!);
  for (const edge of [...edges].sort((a, b) => firstRow(a) - firstRow(b))) {
    entryPort.set(edge, incoming.get(edge.to) ?? 0);
    incoming.set(edge.to, entryPort.get(edge)! + 1);
    let lane = ends.findIndex(end => end < firstRow(edge));
    if (lane < 0) lane = ends.length;
    ends[lane] = Math.max(index.get(edge.from)!, index.get(edge.to)!);
    tracks.set(edge, lane);
  }
  const gutter = edges.length ? Math.min(width / 3, 14 + ends.length * 8) : 4;
  const boxes = new Map<string, Box>();
  let y = 4;
  for (const id of ids) {
    const height = id === origin ? 28 : NODE_H;
    boxes.set(id, { x: gutter, y, width: width - gutter - 4, height });
    y += height + 10;
  }
  for (const edge of edges) {
    const a = boxes.get(edge.from)!, b = boxes.get(edge.to)!;
    const track = gutter - 9 - tracks.get(edge)! * (gutter - 12) / Math.max(1, ends.length - 1);
    const start = a.y + a.height * .70;
    const end = b.y + b.height * (.15 + .4 * (1 + entryPort.get(edge)!) / (1 + incoming.get(edge.to)!));
    edge.points = [{ x: gutter, y: start }, { x: track, y: start }, { x: track, y: end }, { x: gutter, y: end }];
  }
  return { boxes, edges, width, height: y };
}

export function mapLayout(steps: MapStep[], hostWidth = MAX_W): MapLayout {
  const width = Math.max(120, Math.min(MAX_W, Math.floor(hostWidth)));
  const signature = JSON.stringify([width, steps.map(s => [s.id, s.after, s.handoff])]);
  const previous = cache.get(signature);
  if (previous) return previous;
  const ids = steps.map(s => taskKey(s.id));
  if (steps.some(s => s.handoff?.from === null)) ids.unshift(origin);
  const known = new Set(ids);
  const edges: Edge[] = [];
  for (const s of steps) {
    const to = taskKey(s.id);
    for (const id of new Set(s.after)) if (id !== s.id && known.has(taskKey(id))) edges.push({ from: taskKey(id), to, kind: 'prerequisite', points: [] });
    if (s.handoff) {
      const from = s.handoff.from === null ? origin : taskKey(s.handoff.from);
      if (from !== to && known.has(from)) edges.push({ from, to, kind: 'handoff', points: [] });
    }
  }
  let result: MapLayout | undefined;
  if (ids.length && ids.length <= 32) {
    const graph = new dagre.graphlib.Graph({ multigraph: true }).setGraph({ rankdir: 'TB', ranksep: 32, nodesep: 16, marginx: 4, marginy: 4 });
    for (const id of ids) graph.setNode(id, { width: id === origin ? 122 : NODE_W, height: id === origin ? 28 : NODE_H });
    for (const e of edges) graph.setEdge(e.from, e.to, {}, e.kind);
    dagre.layout(graph);
    const size = graph.graph();
    if (size.width! <= width) {
      const boxes = new Map<string, Box>();
      for (const id of ids) {
        const n = graph.node(id);
        boxes.set(id, { x: n.x - n.width / 2, y: n.y - n.height / 2, width: n.width, height: n.height });
      }
      for (const e of edges) e.points = graph.edge(e.from, e.to, e.kind).points;
      result = { width: size.width!, height: size.height!, edges, boxes };
    }
  }
  result ??= stacked(ids, edges, Math.min(width, 460));
  cache.set(signature, result);
  return result;
}

export function mapTileSize(steps: MapStep[], available = MAX_W + 32) {
  const graph = mapLayout(steps, available - 32);
  return { width: Math.min(available, Math.max(334, graph.width + 32)), height: Math.min(graph.height, MAX_GRAPH_HEIGHT) + 122 };
}
