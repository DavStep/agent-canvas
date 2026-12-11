// generate_diagram: a Mermaid flowchart as a mind board's notes and connections, in ranks from its
// direction (TD/TB down, LR right, BT up, RL left). The parser takes what flowcharts are mostly
// made of: nodes with [ ], ( ), (( )), { }, [[ ]], >] or [( )] labels, and links (-->, ---, -.->,
// ==>, with |text| or -- text -->); anything else (styles, subgraphs, click) is skipped.
import type { MindPatch } from '../../shared/mindBoards.ts';

const SHAPE = /^([A-Za-z0-9_][\w-]*)\s*(\[\[(.+?)\]\]|\[\((.+?)\)\]|\(\((.+?)\)\)|\[(.+?)\]|\((.+?)\)|\{(.+?)\}|>(.+?)\])?/;
const LINK = /^\s*(?:--\s*([^->|]+?)\s*)?(-->|---|-\.->|-\.-|==>|===|--o|--x)\s*(?:\|([^|]*)\|)?\s*/;

const idOf = (raw: string) => ('d-' + raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')).slice(0, 64);
const clean = (s: string) => s.replace(/^["']|["']$/g, '').replace(/<br\s*\/?>/gi, '\n').trim();

export function diagramPatch(source: string, at: { x: number; y: number }): Required<Pick<MindPatch, 'nodes' | 'connect'>> {
  const lines = source.split(/\r?\n|;/).map(l => l.trim()).filter(Boolean);
  let dir = 'TD', flowchart = false;
  const labels = new Map<string, string>();
  const order: string[] = [];
  const edges: { from: string; to: string; label?: string }[] = [];
  const seen = (id: string, label?: string) => {
    if (!labels.has(id)) { labels.set(id, label ?? id); order.push(id); } else if (label) labels.set(id, label);
  };
  for (const line of lines) {
    const head = /^(graph|flowchart)\s+(TD|TB|LR|RL|BT)?/i.exec(line);
    if (head) { dir = (head[2] ?? 'TD').toUpperCase(); flowchart = true; continue; }
    if (!flowchart) continue;
    if (/^(%%|style|classDef|class|click|linkStyle|subgraph|end\b|direction)/.test(line)) continue;
    let rest = line, prev: string | null = null, pending: string | undefined;
    for (let guard = 0; rest && guard < 50; guard++) {
      const m = SHAPE.exec(rest);
      if (!m) break;
      const id = m[1]!;
      const label = [m[3], m[4], m[5], m[6], m[7], m[8], m[9]].find(v => v !== undefined);
      seen(id, label !== undefined ? clean(label) : undefined);
      if (prev) edges.push({ from: prev, to: id, ...(pending && { label: pending }) });
      rest = rest.slice(m[0].length);
      const link = LINK.exec(rest);
      if (!link) break;
      pending = clean(link[3] ?? link[1] ?? '') || undefined;
      prev = id;
      rest = rest.slice(link[0].length);
    }
  }
  if (!order.length) throw new Error('No flowchart nodes found: start with "flowchart TD" and lines such as A[Start] --> B[Next].');
  if (order.length > 150) throw new Error('A diagram has at most 150 nodes.');
  // Ranks: the longest path from a node with nothing before it, once the links that close a loop
  // (found depth first, in the order written) are set aside.
  const out = new Map(order.map(id => [id, [] as string[]]));
  for (const e of edges) if (e.from !== e.to) out.get(e.from)!.push(e.to);
  const state = new Map<string, 1 | 2>();
  const forward: { from: string; to: string }[] = [];
  const topo: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    for (const to of out.get(id)!) {
      if (state.get(to) === 1) continue;
      forward.push({ from: id, to });
      if (!state.has(to)) visit(to);
    }
    state.set(id, 2);
    topo.unshift(id);
  };
  for (const id of order) if (!state.has(id)) visit(id);
  const rank = new Map(order.map(id => [id, 0]));
  for (const id of topo) for (const e of forward) if (e.from === id) rank.set(e.to, Math.max(rank.get(e.to)!, rank.get(id)! + 1));
  const byRank = new Map<number, string[]>();
  for (const id of order) { const r = rank.get(id)!; byRank.set(r, [...byRank.get(r) ?? [], id]); }
  const ranks = Math.max(...byRank.keys());
  const across = dir === 'LR' || dir === 'RL', backward = dir === 'RL' || dir === 'BT';
  const STEP_MAIN = across ? 320 : 200, STEP_CROSS = across ? 180 : 300;
  const nodes = order.map(id => {
    const r = backward ? ranks - rank.get(id)! : rank.get(id)!;
    const i = byRank.get(rank.get(id)!)!.indexOf(id);
    const main = r * STEP_MAIN, cross = i * STEP_CROSS;
    return { id: idOf(id), text: labels.get(id)!.slice(0, 4000), x: at.x + (across ? main : cross), y: at.y + (across ? cross : main) };
  });
  const connect = edges.filter(e => e.from !== e.to).map(e => ({ from: idOf(e.from), to: idOf(e.to) }));
  const unique = new Map(connect.map(c => [[c.from, c.to].sort().join(':'), c]));
  return { nodes, connect: [...unique.values()] };
}
