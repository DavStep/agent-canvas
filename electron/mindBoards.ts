import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mediaTypes } from '../shared/chatMedia.ts';
import { relativeSteps } from '../shared/files.ts';
import {
  assetId, boardId, boardSchema, edgeKey, MAX_NODES, node as nodeSchema, patchSchema, uiSpec,
  type Author, type BoardChange, type BoardTile, type BoardView, tileSchema, type IncomingMedia, type MediaSource, type MindBoard, type MindBoardsApi, type MindEdge, type MindNode, type MindPatch, type Placement,
} from '../shared/mindBoards.ts';
import { applyStyle, arrange, besideFrame, childrenOf, copyId, describeChange, isFrame, sizeOf, usesDesign } from '../shared/designBoard.ts';
import { RecentCache } from '../shared/recentCache.ts';
import { projectFolders } from '../server/agent/projectFolders.ts';
import { saveJsonAtomic } from '../server/persist.ts';
import { sniffImage } from './boardImages.ts';
import { confine, projectRoot, type ProjectFilesOptions } from './files.ts';
import { imageDims } from './imageDims.ts';

interface Options extends ProjectFilesOptions {
  dataDir: string;
  artifact(root: string, session: string, media: string): Promise<string | null>;
  attachment(root: string, file: string): Promise<string | null>;
  pick(): Promise<string[]>;
  fetchFile(url: string, init: RequestInit): Promise<Response>;
  /** A board (or its tile) was saved: an open editor or tile for it reads it again. */
  onChange?(change: BoardChange): void;
}
const missing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';
const maxBytes = 512 * 1024 * 1024;
/** Pasted and dropped files come over IPC as bytes. */
const maxIncoming = 64 * 1024 * 1024;
const HISTORY = 30;
const dataFile = (dir: string, id: string) => path.join(dir, id + '.json');
const historyFile = (dir: string, id: string) => path.join(dir, id + '.history.json');
/** The board's tile on the canvas, apart from the board so it has no history and older copies ignore it. */
const tileFile = (dir: string, id: string) => path.join(dir, id + '.tile.json');
async function readTile(dir: string, id: string): Promise<BoardTile | undefined> {
  try { return tileSchema.parse(JSON.parse(await fs.readFile(tileFile(dir, id), 'utf8'))); } catch { return undefined; }
}

/** One saved change: the nodes and connections it touched, before and after. */
interface Entry { summary: string; by: Author; before: Record<string, MindNode | null>; after: Record<string, MindNode | null>; edges: { before: MindEdge[]; after: MindEdge[] } }

async function readBoard(dir: string, id: string) {
  return boardSchema.parse(JSON.parse(await fs.readFile(dataFile(dir, id), 'utf8')));
}
async function readHistory(dir: string, id: string): Promise<Entry[]> {
  try {
    const list = JSON.parse(await fs.readFile(historyFile(dir, id), 'utf8'));
    return Array.isArray(list) ? list as Entry[] : [];
  } catch { return []; }
}
const view = (board: MindBoard, history: Entry[]): BoardView => {
  const last = history.at(-1);
  return last ? { ...board, undo: { summary: last.summary, by: last.by } } : board;
};
const assetsIn = (history: Entry[]) => history.flatMap(e => [...Object.values(e.before), ...Object.values(e.after)].flatMap(n => n?.asset ? [n.asset] : []));

/** The private copy is made first. Its bytes determine its type and its repeat-safe name. */
async function keep(file: string, dir: string): Promise<{ asset: string; media?: { w: number; h: number } }> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const temp = path.join(dir, randomUUID() + '.part');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw new Error('Choose a media file of at most 512 MB.');
    const head = Buffer.alloc(Math.min(stat.size, 256 * 1024));
    await handle.read(head, 0, head.length, 0);
    const image = sniffImage(head.subarray(0, 64));
    let ext = image?.ext;
    if (!ext && head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) ext = 'webm';
    if (!ext && head.toString('ascii', 4, 8) === 'ftyp') ext = head.toString('ascii', 8, 12) === 'qt  ' ? 'mov' : 'mp4';
    if (!ext && head.toString('ascii', 0, 4) === 'OggS') ext = 'ogv';
    if (!ext || !Object.hasOwn(mediaTypes, ext)) throw new Error('Choose a supported local image or video.');
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const out = await fs.open(temp, 'wx', 0o600);
    const digest = createHash('sha256');
    try {
      for await (const chunk of handle.createReadStream({ start: 0, end: stat.size - 1, autoClose: false })) {
        digest.update(chunk);
        await out.writeFile(chunk);
      }
    } finally { await out.close(); }
    const asset = digest.digest('hex') + '.' + ext;
    await fs.rename(temp, path.join(dir, asset));
    const media = image ? imageDims(head) : null;
    return media ? { asset, media } : { asset };
  } finally {
    await handle.close();
    await fs.rm(temp, { force: true });
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function createMindBoards(opts: Options): MindBoardsApi & {
  remove(root: string, id: string): Promise<void>;
  pick(root: string, id: string, at?: Placement): Promise<BoardView>;
  /** Pasted or dropped images and videos, kept like picked ones. */
  importMedia(root: string, id: string, files: IncomingMedia[], at?: Placement): Promise<BoardView>;
  serve(request: Request): Promise<Response>;
  /** A retained copy's file, for the agent's read of a board. */
  assetFile(root: string, id: string, asset: string): Promise<string>;
  /** Shows or hides a board on its project's zone, or sizes its tile; the rest of the tile stays. */
  setTile(root: string, id: string, tile: unknown): Promise<BoardTile>;
} {
  const homes = new RecentCache<string, Promise<string>>(64);
  function folder(root: string) {
    const cached = homes.get(root);
    if (cached) return cached;
    const dir = projectFolders(root).then(roots => path.join(opts.dataDir, createHash('sha256').update(roots[0] ?? root).digest('hex')));
    homes.set(root, dir);
    void dir.catch(() => homes.delete(root));
    return dir;
  }
  const pending = new Map<string, Promise<unknown>>();
  async function serialize<T>(key: string, run: () => Promise<T>): Promise<T> {
    const next = Promise.resolve(pending.get(key)).catch(() => {}).then(run);
    pending.set(key, next);
    try { return await next; } finally { if (pending.get(key) === next) pending.delete(key); }
  }

  /** Saves the board and its history, then removes copies that neither names any more. */
  async function commit(dir: string, before: MindBoard, after: MindBoard, history: Entry[], candidates: Set<string>) {
    const board = boardSchema.parse({ ...after, version: usesDesign(after) ? 2 : 1 });
    const kept = history.slice(-HISTORY);
    await saveJsonAtomic(dataFile(dir, board.id), board);
    await saveJsonAtomic(historyFile(dir, board.id), kept);
    const retained = new Set([...board.nodes.flatMap(n => n.asset ? [n.asset] : []), ...assetsIn(kept)]);
    for (const n of before.nodes) if (n.asset) candidates.add(n.asset);
    for (const asset of candidates) if (!retained.has(asset)) await fs.rm(path.join(dir, board.id, asset), { force: true }).catch(() => {});
    return { board, kept };
  }
  function entryOf(before: MindBoard, after: MindBoard, by: Author): Entry | null {
    const was = new Map(before.nodes.map(n => [n.id, n])), now = new Map(after.nodes.map(n => [n.id, n]));
    const e: Entry = { summary: '', by, before: {}, after: {}, edges: { before: [], after: [] } };
    for (const id of new Set([...was.keys(), ...now.keys()])) {
      if (same(was.get(id), now.get(id))) continue;
      e.before[id] = was.get(id) ?? null;
      e.after[id] = now.get(id) ?? null;
    }
    const oldEdges = new Map(before.connections.map(c => [edgeKey(c), c])), newEdges = new Map(after.connections.map(c => [edgeKey(c), c]));
    e.edges.before = [...oldEdges].filter(([k]) => !newEdges.has(k)).map(([, c]) => c);
    e.edges.after = [...newEdges].filter(([k]) => !oldEdges.has(k)).map(([, c]) => c);
    const touched = Object.keys(e.after);
    if (!touched.length && !e.edges.before.length && !e.edges.after.length) return before.name === after.name ? null : { ...e, summary: 'Rename the board' };
    e.summary = describeChange(touched.flatMap(id => e.before[id] ?? []), touched.flatMap(id => e.after[id] ?? []), e.edges.before.length + e.edges.after.length);
    return e;
  }

  async function edit(root: string, patch: MindPatch, by: Author, picked = new Map<string, string>(), at: Placement = {}) {
    const dir = await folder(root);
    const assets = path.join(dir, patch.id);
    let before: MindBoard, created = false;
    try { before = await readBoard(dir, patch.id); } catch (err) {
      if (!missing(err)) throw err;
      if (!patch.name) throw new Error('Give the new board a name.');
      before = { version: 1, id: patch.id, name: patch.name, nodes: [], connections: [] };
      created = true;
    }
    const history = await readHistory(dir, patch.id);
    async function resolveSource(src: MediaSource) {
      if ('asset' in src) {
        const owner = before.nodes.find(n => n.asset === src.asset);
        if (!owner) throw new Error('Choose an asset already on this board.');
        return { asset: src.asset, ...(owner.media && { media: owner.media }) };
      }
      let file: string | null;
      if ('projectFile' in src) file = await confine(root, relativeSteps(src.projectFile));
      else if ('attachment' in src) file = await opts.attachment(root, src.attachment);
      else file = await opts.artifact(root, src.session, src.media);
      if (!file) throw new Error('That media is unavailable in this project.');
      return keep(file, assets);
    }
    const nodes = new Map(before.nodes.map(n => [n.id, n]));
    const edges = new Map(before.connections.map(e => [edgeKey(e), e]));
    const newAssets = new Set<string>();
    let committed = false;
    const drop = (id: string) => {
      nodes.delete(id);
      for (const [key, e] of edges) if (e.from === id || e.to === id) edges.delete(key);
    };
    const all = () => ({ nodes: [...nodes.values()] });
    try {
      for (const id of patch.removeNodes ?? []) {
        // A frame takes what is in it along.
        if (nodes.get(id)?.kind === 'frame') for (const c of [...nodes.values()]) if (c.parent === id) drop(c.id);
        drop(id);
      }
      for (const p of patch.nodes ?? []) {
        const old = nodes.get(p.id);
        const index = nodes.size;
        const node: MindNode = { ...old, id: p.id, text: p.text ?? old?.text ?? '',
          x: p.x ?? old?.x ?? at.x ?? 32 + (index % 3) * 296, y: p.y ?? old?.y ?? at.y ?? 36 + Math.floor(index / 3) * 256 };
        const local = picked.get(p.id);
        if (local || p.source) {
          const kept = local ? await keep(local, assets) : await resolveSource(p.source!);
          node.asset = kept.asset;
          if (kept.media) node.media = kept.media; else delete node.media;
          newAssets.add(node.asset);
        } else if (p.source === null) { delete node.asset; delete node.media; delete node.crop; }
        for (const key of ['w', 'h', 'kind', 'crop', 'parent'] as const) {
          if (p[key] === null) delete node[key];
          else if (p[key] !== undefined) (node as Record<string, unknown>)[key] = p[key];
        }
        if (!old && p.parent === undefined && at.parent && !p.kind) node.parent = at.parent;
        if (p.ui === null) delete node.ui;
        else if (p.ui) node.ui = uiSpec.parse({ ...node.ui, ...p.ui });
        if (p.style === null) delete node.style;
        else if (p.style) node.style = applyStyle(node.style, p.style);
        nodes.set(p.id, nodeSchema.parse(node));
      }
      for (const v of patch.variants ?? []) {
        const from = nodes.get(v.from);
        if (!from || !isFrame(from)) throw new Error(`No frame has the id ${v.from}.`);
        const existing = nodes.get(v.id);
        if (existing) {
          // A retry keeps the copies and any edits to them; only the name and style follow the request.
          if (!isFrame(existing) || existing.from !== v.from) throw new Error(`${v.id} is already on this board and is not a variant of ${v.from}.`);
          nodes.set(v.id, { ...existing, text: v.name ?? existing.text, style: applyStyle(existing.style, v.style) });
          continue;
        }
        const place = besideFrame(all(), from);
        const size = sizeOf(from);
        const style = applyStyle(from.style, v.style);
        const frame: MindNode = { ...from, id: v.id, from: from.id, x: v.x ?? place.x, y: v.y ?? place.y, w: size.w, h: size.h,
          text: v.name ?? `${style.name ?? 'Variant'} · ${from.text || from.id}`, style };
        const copies = childrenOf(all(), from.id).map(c => ({ ...c, id: copyId(v.id, c.id), parent: v.id, from: c.id }));
        for (const c of copies) if (nodes.has(c.id)) throw new Error(`${c.id} is already on this board; choose another variant id.`);
        nodes.set(v.id, frame);
        for (const c of copies) nodes.set(c.id, c);
      }
      for (const a of patch.arrange ?? []) {
        const frame = nodes.get(a.frame);
        if (!frame || !isFrame(frame)) throw new Error(`No frame has the id ${a.frame}.`);
        const children = childrenOf(all(), a.frame);
        const laid = arrange(children, a);
        for (const c of children) nodes.set(c.id, { ...c, ...laid.places.get(c.id)! });
        nodes.set(a.frame, { ...frame, w: laid.w, h: laid.h });
      }
      for (const n of nodes.values()) {
        if (n.parent) {
          const p = nodes.get(n.parent);
          if (!p || !isFrame(p)) throw new Error(`${n.id}: its parent ${n.parent} is not a frame on this board.`);
          if (isFrame(n)) throw new Error(`${n.id}: a frame sits on the board, not in another frame.`);
        }
        if (n.crop && !/\.(png|jpg|gif|webp|avif)$/.test(n.asset ?? '')) throw new Error(`${n.id}: a crop needs an image.`);
        if (n.ui && n.asset) throw new Error(`${n.id}: a component is drawn from its description; give it no media.`);
        if (isFrame(n) && (n.ui || n.asset)) throw new Error(`${n.id}: a frame holds components; it has no media or ui of its own.`);
      }
      if (nodes.size > MAX_NODES) throw new Error(`A board holds at most ${MAX_NODES} nodes.`);
      for (const e of patch.disconnect ?? []) edges.delete(edgeKey(e));
      for (const e of patch.connect ?? []) {
        if (e.from === e.to || !nodes.has(e.from) || !nodes.has(e.to)) throw new Error('Connect two different nodes on this board.');
        edges.set(edgeKey(e), e);
      }
      const after = boardSchema.parse({ ...before, name: patch.name ?? before.name, nodes: [...nodes.values()], connections: [...edges.values()] });
      const entry = entryOf(before, after, by);
      if (!entry && !created) { committed = true; return view(before, history); }
      const { board, kept } = await commit(dir, before, after, entry ? [...history, entry] : history, newAssets);
      committed = true;
      opts.onChange?.({ id: board.id, by, root });
      return view(board, kept);
    } finally {
      if (!committed) {
        const retained = new Set([...before.nodes.flatMap(n => n.asset ? [n.asset] : []), ...assetsIn(history)]);
        for (const asset of newAssets) if (!retained.has(asset)) await fs.rm(path.join(assets, asset), { force: true }).catch(() => {});
      }
    }
  }

  /** Takes back the latest change, node by node, where nobody has changed that node since; the rest stays. */
  async function undoLast(root: string, id: string, by: Author) {
    const dir = await folder(root);
    const before = await readBoard(dir, id);
    const history = await readHistory(dir, id);
    const last = history.pop();
    if (!last) throw new Error('Nothing to undo on this board.');
    const nodes = new Map(before.nodes.map(n => [n.id, n]));
    const order = before.nodes.map(n => n.id);
    for (const [nid, was] of Object.entries(last.before)) {
      if (!same(nodes.get(nid) ?? null, last.after[nid] ?? null)) continue;
      if (was) { if (!nodes.has(nid)) order.push(nid); nodes.set(nid, was); } else nodes.delete(nid);
    }
    // A restored part whose frame is gone comes back loose.
    for (const [nid, n] of nodes) if (n.parent && !nodes.get(n.parent)) { const { parent: _, ...rest } = n; nodes.set(nid, rest); }
    const edges = new Map(before.connections.map(c => [edgeKey(c), c]));
    for (const c of last.edges.after) edges.delete(edgeKey(c));
    for (const c of last.edges.before) if (nodes.has(c.from) && nodes.has(c.to)) edges.set(edgeKey(c), c);
    const after: MindBoard = { ...before, nodes: order.filter(n => nodes.has(n)).map(n => nodes.get(n)!), connections: [...edges.values()] };
    const { board, kept } = await commit(dir, before, after, history, new Set(Object.values(last.after).flatMap(n => n?.asset ? [n.asset] : [])));
    opts.onChange?.({ id, by, root });
    return view(board, kept);
  }

  // Owner and agent go through the same read/merge/rename, even after a rejected batch.
  async function update(root: string, value: MindPatch, by: Author = 'owner', picked?: Map<string, string>, at?: Placement) {
    const patch = patchSchema.parse(value);
    const real = await projectRoot(root, opts);
    const key = dataFile(await folder(real), patch.id);
    return serialize(key, () => edit(real, patch, by, picked, at));
  }
  /** Picked, pasted or dropped files as one change: cascaded a little from the place, in a frame when given. */
  async function addFiles(root: string, id: string, files: { file: string; name: string }[], at: Placement = {}) {
    const parent = at.parent === undefined ? undefined : boardId.parse(at.parent);
    const picked = new Map(files.map(f => [randomUUID() as string, f]));
    const step = 32;
    return update(root, { id, nodes: [...picked].map(([nid, f], i) => ({ id: nid, text: f.name.slice(0, 4000),
      ...(at.x !== undefined && { x: Math.max(0, Math.round(at.x) + i * step) }), ...(at.y !== undefined && { y: Math.max(0, Math.round(at.y) + i * step) }) })) },
    'owner', new Map([...picked].map(([nid, f]) => [nid, f.file])), { ...at, ...(parent && { parent }) });
  }
  return {
    async list(root) {
      const dir = await folder(await projectRoot(root, opts));
      let files: string[];
      try { files = await fs.readdir(dir); } catch (err) { if (missing(err)) return []; throw err; }
      const results = [];
      for (const f of files) if (f.endsWith('.json') && boardId.safeParse(f.slice(0, -5)).success) {
        try {
          const { id, name } = await readBoard(dir, f.slice(0, -5));
          const tile = await readTile(dir, id);
          results.push(tile ? { id, name, tile } : { id, name });
        } catch (err) {
          // One unreadable board (from a newer copy of the app, say) leaves the others listed.
          if (!missing(err) && !(err instanceof SyntaxError) && (err as Error).name !== 'ZodError') throw err;
        }
      }
      return results.sort((a, b) => a.name.localeCompare(b.name));
    },
    async read(root, id) {
      const dir = await folder(await projectRoot(root, opts));
      const board = await readBoard(dir, boardId.parse(id));
      return view(board, await readHistory(dir, board.id));
    },
    update: (root, patch, by) => update(root, patch, by),
    async undo(root, value, by = 'owner') {
      const id = boardId.parse(value);
      const real = await projectRoot(root, opts);
      return serialize(dataFile(await folder(real), id), () => undoLast(real, id, by));
    },
    async remove(root, value) {
      const id = boardId.parse(value);
      const real = await projectRoot(root, opts);
      const dir = await folder(real);
      const file = dataFile(dir, id);
      await serialize(file, async () => {
        await fs.rm(file, { force: true });
        await fs.rm(historyFile(dir, id), { force: true });
        await fs.rm(tileFile(dir, id), { force: true });
        await fs.rm(path.join(dir, id), { recursive: true, force: true });
      });
      opts.onChange?.({ id, by: 'owner', root: real });
    },
    async pick(root, value, at) {
      const id = boardId.parse(value);
      await this.read(root, id);
      const files = await opts.pick();
      if (!files.length) return this.read(root, id);
      return addFiles(root, id, files.map(file => ({ file, name: path.basename(file) })), at);
    },
    async importMedia(root, value, files, at) {
      const id = boardId.parse(value);
      await this.read(root, id);
      if (!Array.isArray(files) || !files.length || files.length > 20) throw new Error('Add between 1 and 20 files at once.');
      const dir = path.join(opts.dataDir, '.incoming', randomUUID());
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      try {
        const kept: { file: string; name: string }[] = [];
        for (const [i, f] of files.entries()) {
          const data = f?.data;
          if (!(data instanceof Uint8Array) || data.byteLength < 1 || data.byteLength > maxIncoming) throw new Error('Paste or drop an image or video of at most 64 MB.');
          const file = path.join(dir, String(i));
          await fs.writeFile(file, data, { mode: 0o600 });
          kept.push({ file, name: String(f.name ?? '').replace(/[\0/\\]/g, '').trim().slice(0, 120) || 'Pasted image' });
        }
        return await addFiles(root, id, kept, at);
      } finally { await fs.rm(dir, { recursive: true, force: true }); }
    },
    async setTile(root, value, change) {
      const id = boardId.parse(value);
      const patch = tileSchema.parse(change);
      const real = await projectRoot(root, opts);
      const dir = await folder(real);
      return serialize(dataFile(dir, id), async () => {
        await readBoard(dir, id);
        const tile = tileSchema.parse({ ...await readTile(dir, id), ...patch });
        await saveJsonAtomic(tileFile(dir, id), tile);
        opts.onChange?.({ id, by: 'owner', root: real });
        return tile;
      });
    },
    async assetFile(root, value, asset) {
      const id = boardId.parse(value);
      const dir = await folder(await projectRoot(root, opts));
      if (!(await readBoard(dir, id)).nodes.some(n => n.asset === assetId.parse(asset))) throw new Error('No such media on this board.');
      return path.join(dir, id, asset);
    },
    async serve(request) {
      try {
        const q = new URL(request.url).searchParams;
        const real = await projectRoot(q.get('root'), opts);
        const board = boardId.parse(q.get('board'));
        const asset = assetId.parse(q.get('asset'));
        if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
        const dir = await folder(real);
        if (!(await readBoard(dir, board)).nodes.some(n => n.asset === asset)) return new Response(null, { status: 404 });
        const range = request.headers.get('range');
        const res = await opts.fetchFile(pathToFileURL(path.join(dir, board, asset)).href, { method: request.method, headers: range ? { Range: range } : {} });
        const headers = new Headers(res.headers);
        headers.set('Content-Type', mediaTypes[path.extname(asset).slice(1)]!);
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(res.body, { status: res.status, headers });
      } catch { return new Response(null, { status: 404 }); }
    },
  };
}
