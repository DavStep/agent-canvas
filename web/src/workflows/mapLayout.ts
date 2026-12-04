import { COLUMN_W } from '../../../shared/cardSlots.ts';
import { INFRA_WIDTH } from '../board/zoneGeometry.ts';
import dagre from '@dagrejs/dagre';
import { RecentCache } from '../../../shared/recentCache.ts';
import type { MapStep } from './boardMaps.ts';

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
type Edge = { from: string; to: string; kind: 'prerequisite' | 'handoff'; points: Point[] };
export interface MapLayout { trunks?: { from: string; points: Point[] }[]; boxes: Map<string, Box>; edges: Edge[]; width: number; height: number }
export const origin = 'origin';
export const taskKey = (id: string) => 'step:' + id;
const cache = new RecentCache<string, MapLayout>(32);
function nodeSize(chip: boolean) {
  return chip ? { width: INFRA_WIDTH, height: 44 } : { width: COLUMN_W, height: 90 };
}
const MAX_W = 4 * COLUMN_W + 3 * 16 + 8;
export const MAX_GRAPH_HEIGHT = 660;

// Dagre and the stacked tracks meet rectangular bounds. Pull a corner port onto the
// circular end of an operation chip so even a diagonal arrow touches its surface.
function chipPort(box: Box, point: Point): Point {
  const radius = box.height / 2;
  const cx = Math.max(box.x + radius, Math.min(point.x, box.x + box.width - radius));
  const cy = box.y + radius;
  const dx = point.x - cx, dy = point.y - cy;
  const distance = Math.hypot(dx, dy);
  return distance > radius ? { x: cx + dx * radius / distance, y: cy + dy * radius / distance } : point;
}

// For narrow hosts or unusually large histories, keep text at normal size. Route each
// overlapping interval via a separate track beside the boxes; arrows end on the destination.
function stacked(ids: string[], edges: Edge[], width: number, chips: ReadonlySet<string>): MapLayout {
  const index = new Map(ids.map((id, i) => [id, i]));
  const fans = new Map<string, Edge[]>();
  for (const edge of edges) if (edge.kind === 'handoff') {
    const fan = fans.get(edge.from) ?? [];
    fan.push(edge); fans.set(edge.from, fan);
  }
  const buses = new Map<Edge, Edge[]>();
  for (const fan of fans.values()) if (fan.length >= 4) for (const edge of fan) buses.set(edge, fan);
  const ends: number[] = [];
  const tracks = new Map<Edge, number>();
  const incoming = new Map<string, number>();
  const entryPort = new Map<Edge, number>();
  const firstRow = (e: Edge) => Math.min(index.get(e.from)!, index.get(e.to)!);
  for (const edge of [...edges].sort((a, b) => firstRow(a) - firstRow(b))) {
    entryPort.set(edge, incoming.get(edge.to) ?? 0);
    incoming.set(edge.to, entryPort.get(edge)! + 1);
  }
  // Allocate one lane for a shared handoff bus, reserving its full range even
  // in a mixed dependency graph. Prerequisites retain their own solid routes.
  const spans = edges.filter(edge => !buses.has(edge) || buses.get(edge)![0] === edge).map(edge => {
    const members = buses.get(edge) ?? [edge];
    const rows = [index.get(edge.from)!, ...members.map(e => index.get(e.to)!)];
    return { members, first: Math.min(...rows), last: Math.max(...rows) };
  }).sort((a, b) => a.first - b.first);
  for (const span of spans) {
    let lane = ends.findIndex(end => end < span.first);
    if (lane < 0) lane = ends.length;
    ends[lane] = span.last;
    for (const edge of span.members) tracks.set(edge, lane);
  }
  const gutter = edges.length ? Math.min(width / 3, 14 + ends.length * 8) : 4;
  const boxes = new Map<string, Box>();
  let y = 4;
  for (const id of ids) {
    const size = id === origin ? { width: 122, height: 28 } : nodeSize(chips.has(id));
    const { height } = size;
    boxes.set(id, { x: gutter, y, width: Math.min(width - gutter - 4, size.width), height });
    y += height + 10;
  }
  for (const edge of edges) {
    const a = boxes.get(edge.from)!, b = boxes.get(edge.to)!;
    const track = gutter - 9 - tracks.get(edge)! * (gutter - 12) / Math.max(1, ends.length - 1);
    const start = a.y + a.height * .70;
    const end = b.y + b.height * (.15 + .4 * (1 + entryPort.get(edge)!) / (1 + incoming.get(edge.to)!));
    edge.points = [{ x: gutter, y: start }, { x: track, y: start }, { x: track, y: end }, { x: gutter, y: end }];
  }
  const trunks: NonNullable<MapLayout['trunks']> = [];
  for (const fan of fans.values()) {
    if (fan.length < 4) continue;
    const first = fan[0]!, [port, turn] = first.points;
    const ys = [turn!.y, ...fan.map(e => e.points[2]!.y)];
    const fromPort = chips.has(first.from) ? chipPort(boxes.get(first.from)!, port!) : port!;
    trunks.push({ from: first.from, points: [fromPort, turn!, { x: turn!.x, y: Math.min(...ys) }, { x: turn!.x, y: Math.max(...ys) }] });
    for (const edge of fan) edge.points = edge.points.slice(2);
  }
  return { boxes, edges, trunks, width, height: y };
}

export function mapLayout(steps: MapStep[], hostWidth = MAX_W): MapLayout {
  const width = Math.max(120, Math.min(MAX_W, Math.floor(hostWidth)));
  const signature = JSON.stringify([width, steps.map(s => [s.id, s.after, s.handoff, s.chatKind === 'infra'])]);
  const previous = cache.get(signature);
  if (previous) return previous;
  const chips = new Set(steps.filter(s => s.chatKind === 'infra').map(s => taskKey(s.id)));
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
    for (const id of ids) graph.setNode(id, id === origin ? { width: 122, height: 28 } : nodeSize(chips.has(id)));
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
  result ??= stacked(ids, edges, Math.min(width, 460), chips);
  const busSources = new Set(result.trunks?.map(t => t.from));
  for (const edge of result.edges) {
    const points = edge.points;
    if (chips.has(edge.from) && !(edge.kind === 'handoff' && busSources.has(edge.from))) points[0] = chipPort(result.boxes.get(edge.from)!, points[0]!);
    if (chips.has(edge.to)) points[points.length - 1] = chipPort(result.boxes.get(edge.to)!, points[points.length - 1]!);
  }
  cache.set(signature, result);
  return result;
}

export function mapTileSize(steps: MapStep[], available = MAX_W + 32) {
  const graph = mapLayout(steps, available - 32);
  return { width: Math.min(available, Math.max(334, graph.width + 32)), height: Math.min(graph.height, MAX_GRAPH_HEIGHT) + 122 };
}
